import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'

/** Source rectangles from Factorio 2.1.24 core/prototypes/style.lua and utility-sprites.lua. */
export async function prepareGuiAssets(gameData, output) {
    const graphics = join(gameData, 'core/graphics')
    const destination = join(output, 'foundry-gui')
    await mkdir(destination, { recursive: true })
    const read = async path => PNG.sync.read(await readFile(path))
    const atlas = await read(join(graphics, 'gui-new.png'))
    const crop = async (source, name, x, y, width, height = width) => {
        const part = new PNG({ width, height })
        PNG.bitblt(source, part, x, y, width, height, 0, 0)
        await writeFile(join(destination, name + '.png'), PNG.sync.write(part))
    }
    for (const [name, x, y] of [
        ['window', 0, 0],
        ['inside', 68, 0],
        ['deep', 34, 0],
        ['tab', 102, 0],
        ['tab-selected', 136, 0],
        ['tab-hover', 153, 0],
        ['button', 0, 17],
        ['button-disabled', 17, 17],
        ['button-hover', 34, 17],
        ['button-down', 51, 17],
    ]) {
        await crop(atlas, name, x, y, 17)
    }
    for (const [row, colour] of ['gray', 'blue', 'red', 'green'].entries()) {
        for (const [column, state] of ['up', 'disabled', 'hover', 'down'].entries()) {
            await crop(atlas, colour + '-' + state, 312 + 17 * column, 744 + 16 * row, 16)
        }
    }
    await crop(atlas, 'handle', 200, 8, 8)
    await crop(atlas, 'inventory-slot', 0, 424, 80)
    await crop(atlas, 'inventory-hover', 80, 424, 80)
    await crop(atlas, 'inventory-selected', 504, 136, 80)
    await crop(atlas, 'quick-slot', 0, 736, 80)
    await crop(atlas, 'quick-hover', 80, 736, 80)
    await crop(await read(join(graphics, 'side-menu-buttons.png')), 'library', 0, 0, 64)
    for (const name of [
        'search',
        'backward-arrow',
        'forward-arrow',
        'close-fat',
        'list-view',
        'grid-view',
        'slots-view',
        'import',
        'export',
        'copy',
        'dropdown',
        'center',
        'slot-item-in-hand-black',
    ]) {
        const img = await read(join(graphics, 'icons/mip', name + '.png'))
        await crop(img, name, 0, 0, img.height)
    }
    for (const name of [
        'alt-mode',
        'undo',
        'copy',
        'cut',
        'paste',
        'redo',
        'import-string',
        'new-blueprint',
        'new-blueprint-book',
        'new-deconstruction-planner',
        'new-upgrade-planner',
        'new-copper-wire',
        'new-red-wire',
        'new-green-wire',
        'tall-entities',
    ]) {
        const img = await read(
            join(gameData, 'base/graphics/icons/shortcut-toolbar/mip', name + '-x56.png')
        )
        // The strip stores the 56px and 28px mip levels side by side.
        await crop(img, 'shortcut-' + name, 0, 0, 56)
    }
}
