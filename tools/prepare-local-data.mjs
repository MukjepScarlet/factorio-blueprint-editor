import { spawnSync } from 'node:child_process'
import { constants } from 'node:fs'
import {
    access,
    copyFile,
    mkdir,
    mkdtemp,
    readFile,
    readdir,
    rename,
    rm,
    writeFile,
} from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { parseArgs } from 'node:util'
import { prepareGuiAssets } from './prepare-gui-assets.mjs'

const version = '2.1.24'
const root = fileURLToPath(new URL('../', import.meta.url))
const source = join(root, 'packages/exporter/src/export-data')
const { values } = parseArgs({
    options: {
        'factorio-dir': { type: 'string' },
        output: { type: 'string' },
        locale: { type: 'string', default: 'zh-CN' },
    },
})
const installation = values['factorio-dir'] ?? process.env.FACTORIO_DIR
if (!installation) throw new Error('Set --factorio-dir to your Factorio 2.1.24 installation.')
const game = resolve(installation)
const data = join(game, 'data')
const exe = join(game, 'bin/x64', process.platform === 'win32' ? 'factorio.exe' : 'factorio')
const modules = ['base', 'elevated-rails', 'quality', 'recycler', 'space-age']
const output = resolve(values.output ?? join(root, 'packages/exporter/data/local-' + version))
const fromGame = relative(game, output)
if (!fromGame || (!isAbsolute(fromGame) && fromGame !== '..' && !fromGame.startsWith('..' + sep))) {
    throw new Error('Choose an output directory outside the game installation.')
}
const info = async path => JSON.parse(await readFile(path, 'utf8'))
for (const name of modules) {
    const mod = await info(join(data, name, 'info.json'))
    if (mod.version !== version)
        throw new Error(`Expected ${name} ${version}, found ${mod.version}.`)
}
const gameVersion = spawnSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true })
if (!gameVersion.stdout?.includes('Version: ' + version + ' ('))
    throw new Error('Unexpected game binary version.')
if (!/^[A-Za-z-]+$/.test(values.locale)) throw new Error('Invalid Factorio locale.')
await access(join(data, 'base/locale', values.locale))

// Do not write to a caller's existing directory unless this tool created it.
const marker = 'local-factorio-build.json'
try {
    await access(output)
    const previous = await info(join(output, marker))
    if (previous.tool !== 'fbe-local-data')
        throw new Error('Output directory belongs to another tool.')
} catch (error) {
    if (error.code !== 'ENOENT' || error.path !== output) throw error
}
await mkdir(dirname(output), { recursive: true })
const temp = await mkdtemp(join(dirname(output), '.local-export-'))
const mods = join(temp, 'mods')
const modDir = join(mods, 'export-data')
const profile = join(temp, 'profile')
const next = join(temp, 'dataset')
let preserveTemp = false

function luaString(text) {
    return (
        '"' +
        text
            .replaceAll('\\', '\\\\')
            .replaceAll('"', '\\"')
            .replaceAll('\r', '\\r')
            .replaceAll('\n', '\\n') +
        '"'
    )
}

async function localeSource(requestedLanguage) {
    const entries = new Map()
    for (const language of new Set(['en', requestedLanguage])) {
        for (const name of ['core', ...modules]) {
            const folder = join(data, name, 'locale', language)
            const files = await readdir(folder).catch(error => {
                if (error.code === 'ENOENT') return []
                throw error
            })
            for (const file of files.filter(file => file.endsWith('.cfg')).sort()) {
                let section = ''
                for (const raw of (await readFile(join(folder, file), 'utf8')).split(/\r?\n/)) {
                    const line = raw.replace(/^\uFEFF/, '')
                    if (line.startsWith('[')) section = line.slice(1, -1)
                    else if (line && !line.startsWith(';') && line.includes('=')) {
                        const i = line.indexOf('=')
                        entries.set(
                            (section && section + '.') + line.slice(0, i),
                            line.slice(i + 1)
                        )
                    }
                }
            }
        }
    }
    return (
        'return {\n' +
        Array.from(entries, ([k, v]) => '[' + luaString(k) + ']=' + luaString(v) + ',').join('\n') +
        '\n}'
    )
}

try {
    await mkdir(join(modDir, 'scenarios/export-data'), { recursive: true })
    await mkdir(profile)
    await mkdir(next)
    const exportMod = await info(join(source, 'info.json'))
    exportMod.factorio_version = '2.1'
    exportMod.dependencies = modules.map(name => name + ' = ' + version)
    await writeFile(join(modDir, 'info.json'), JSON.stringify(exportMod))
    await writeFile(
        join(mods, 'mod-list.json'),
        JSON.stringify({ mods: [...modules, 'export-data'].map(name => ({ name, enabled: true })) })
    )
    await copyFile(join(source, 'control.lua'), join(modDir, 'scenarios/export-data/control.lua'))
    await copyFile(join(source, 'data-final-fixes.lua'), join(modDir, 'data-final-fixes.lua'))
    const config = join(temp, 'config.ini')
    await writeFile(
        config,
        '[path]\nread-data=' +
            data.replaceAll('\\', '/') +
            '\nwrite-data=' +
            profile.replaceAll('\\', '/') +
            '\n'
    )
    const files = new Set()
    const locales = {}
    let dataset
    for (const language of new Set([values.locale, 'zh-CN', 'en'])) {
        await writeFile(join(modDir, 'locale.lua'), await localeSource(language))
        const dump = join(profile, 'script-output/data.json')
        await rm(dump, { force: true })
        // The exporter scenario deliberately exits after writing its fresh dump.
        const run = spawnSync(
            exe,
            [
                '--config',
                config,
                '--mod-directory',
                mods,
                '--start-server-load-scenario',
                'export-data/export-data',
            ],
            { cwd: temp, windowsHide: true, encoding: 'utf8', timeout: 300000 }
        )
        if (run.error) throw run.error
        const raw = await readFile(dump, 'utf8').catch(() => {
            throw new Error('Factorio export failed.\n' + (run.stdout + run.stderr).slice(-3500))
        })
        dataset = JSON.parse(raw)
        if (!dataset.entities['space-platform-hub'] || !dataset.entities.recycler)
            throw new Error('Incomplete Space Age prototype dump.')
        dataset.fbeGameVersion = version
        dataset.fbeAssetFormat = 'png'
        dataset.fbeLocale = language
        await mkdir(join(next, 'foundry-gui'), { recursive: true })
        const quickbarNames = Object.fromEntries(
            Object.entries(dataset.items).map(([name, proto]) => [name, proto.localised_name])
        )
        await writeFile(
            join(next, 'foundry-gui', 'items.' + language + '.json'),
            JSON.stringify(quickbarNames)
        )
        for (const match of raw.matchAll(/"(__[\w-]+__\/[\w./-]+\.png)"/g)) files.add(match[1])
        locales[language] = language === values.locale ? 'data.json' : 'data.' + language + '.json'
        await writeFile(join(next, locales[language]), JSON.stringify(dataset))
    }
    for (const shortcut of [
        'copy',
        'cut',
        'paste',
        'new-blueprint',
        'new-deconstruction-planner',
        'new-upgrade-planner',
        'new-blueprint-book',
        'tall-entities',
        'undo',
        'redo',
        'alt-mode',
        'import-string',
    ]) {
        files.add('__base__/graphics/icons/shortcut-toolbar/mip/' + shortcut + '-x56.png')
    }
    await prepareGuiAssets(data, next)
    for (const asset of files) {
        const [, name, relative] = /^__([\w-]+)__\/(.+)$/.exec(asset)
        if (!['core', ...modules].includes(name) || relative.split('/').includes('..'))
            throw new Error('Unexpected asset ' + asset)
        const target = join(next, asset)
        await mkdir(dirname(target), { recursive: true })
        await copyFile(join(data, name, relative), target, constants.COPYFILE_FICLONE)
    }
    await writeFile(
        join(next, marker),
        JSON.stringify(
            {
                tool: 'fbe-local-data',
                version,
                modules,
                locale: values.locale,
                locales,
                images: files.size,
            },
            null,
            2
        )
    )
    const previous = join(temp, 'previous')
    const hadPrevious = await rename(output, previous).then(
        () => true,
        error => {
            if (error.code === 'ENOENT') return false
            throw error
        }
    )
    try {
        await rename(next, output)
    } catch (error) {
        if (hadPrevious) {
            try {
                await rename(previous, output)
            } catch (restoreError) {
                preserveTemp = true
                throw new Error('Unable to restore the earlier dataset at ' + previous, {
                    cause: restoreError,
                })
            }
        }
        throw error
    }
    console.log(
        `Factorio ${version}: ${Object.keys(dataset.entities).length} entities, ${Object.keys(dataset.tiles).length} tiles, ${files.size} original images.\n${output}`
    )
} finally {
    if (!preserveTemp) await rm(temp, { recursive: true, force: true })
}
