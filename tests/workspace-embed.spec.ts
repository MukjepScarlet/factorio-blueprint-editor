import { expect, test, type Page } from '@playwright/test'

type Message = {
    type: string
    id?: string
    editable?: boolean
    warnings?: string[]
    blueprint?: typeof source
    scale?: number
    x?: number
    y?: number
    tool?: string | null
    hasClipboard?: boolean
    highEntities?: boolean
    index?: number
    blob?: Blob
}
declare global {
    interface Window {
        workspaceMessages: Message[]
    }
}
const source = {
    blueprint: {
        item: 'blueprint',
        version: 2 * 2 ** 48 + 2 ** 32 + 24 * 2 ** 16,
        label: 'Sparse circuit',
        entities: [
            { entity_number: 203, name: 'constant-combinator', position: { x: 43.5, y: 18.5 } },
            { entity_number: 901, name: 'iron-chest', position: { x: 44.5, y: 21.5 } },
            {
                entity_number: 17,
                name: 'constant-combinator',
                position: { x: 46.5, y: 18.5 },
                quality: 'uncommon',
            },
        ],
        wires: [[203, 2, 17, 2]],
        tiles: [{ name: 'stone-path', position: { x: 43, y: 20 } }],
    },
}

async function open(page: Page, base: string | undefined, mode: string) {
    if (!base) throw new Error('A base URL is required to serve the workspace iframe')
    await page.route('**/__workspace_host', route =>
        route.fulfill({
            contentType: 'text/html',
            body: `<style>*{margin:0}iframe{width:900px;height:600px;border:0}</style>
        <script>window.workspaceMessages=[];addEventListener('message',e=>{
            if(e.source===document.querySelector('iframe').contentWindow && e.origin===location.origin) workspaceMessages.push(e.data)
        })</script><iframe src="${new URL('?embed=' + mode, base.endsWith('/') ? base : base + '/').pathname}?embed=${mode}"></iframe>`,
        })
    )
    await page.goto(new URL('/__workspace_host', base).href)
    await reply(page, 'ready')
}

async function transmit(page: Page, type: string, fields: object = {}) {
    await page.evaluate(
        data => {
            const child = document.querySelector('iframe')?.contentWindow
            if (!child) throw new Error('Workspace iframe missing')
            child.postMessage(data, location.origin)
        },
        { channel: 'factorio-workspace', type, ...fields }
    )
}

async function reply(page: Page, type: string, id?: string): Promise<Message> {
    const match = await page.waitForFunction(
        ({ type, id }) => {
            const messages = window.workspaceMessages
            const error = messages.find(m => m.type === 'error')
            if (error) throw Error(JSON.stringify(error))
            return messages.find(m => m.type === type && (!id || m.id === id))
        },
        { type, id }
    )
    const result = await match.jsonValue()
    if (!result) throw new Error('Missing response to ' + type)
    return result
}

async function viewport(page: Page) {
    const { x, y, scale } = await reply(page, 'viewport')
    if (x === undefined || y === undefined || !scale) throw new Error('Invalid viewport')
    return { x, y, scale }
}

test('a viewer can zoom and mark the original world coordinates but never change the blueprint', async ({
    page,
    baseURL,
}) => {
    await open(page, baseURL, 'viewer')
    await transmit(page, 'load', { id: 'v', blueprint: source })
    expect((await reply(page, 'loaded', 'v')).editable).toBe(false)
    const view = await viewport(page)
    const x = view.x + 43.5 * view.scale,
        y = view.y + 18.5 * view.scale
    await page.mouse.click(x, y)
    const point = await reply(page, 'point')
    expect(point.x).toBeCloseTo(43.5, 1)
    expect(point.y).toBeCloseTo(18.5, 1)
    await page.mouse.wheel(0, 210)
    await page.waitForFunction(
        prev =>
            window.workspaceMessages.some(
                m => m.type === 'viewport' && m.scale !== undefined && m.scale < prev
            ),
        view.scale
    )
    await page.mouse.click(x, y, { button: 'right' })
    await page.keyboard.press('Shift+n')
    await transmit(page, 'export', { id: 'readonly' })
    expect((await reply(page, 'exported', 'readonly')).blueprint).toEqual(source)
    expect(
        await page.evaluate(() => window.workspaceMessages.some(e => e.type === 'changed'))
    ).toBe(false)
})

test('editing preserves sparse circuit IDs, quality and tile coordinates; unsupported mods are protected', async ({
    page,
    baseURL,
}) => {
    await open(page, baseURL, 'editor')
    await transmit(page, 'load', { id: 'edit', blueprint: source })
    const loaded = await reply(page, 'loaded', 'edit')
    expect(loaded.warnings).toEqual([])
    expect(loaded.editable).toBe(true)
    const view = await viewport(page)
    await transmit(page, 'export', { id: 'initial' })
    expect((await reply(page, 'exported', 'initial')).blueprint).toEqual(source)
    await page.mouse.click(view.x + 44.5 * view.scale, view.y + 21.5 * view.scale, {
        button: 'right',
    })
    await reply(page, 'changed')
    await transmit(page, 'export', { id: 'edited' })
    const edited = (await reply(page, 'exported', 'edited')).blueprint?.blueprint
    if (!edited) throw new Error('No edited blueprint returned')
    expect(edited.entities).toEqual(source.blueprint.entities.filter(e => e.entity_number !== 901))
    expect(edited.wires).toEqual(source.blueprint.wires)
    expect(edited.tiles).toEqual(source.blueprint.tiles)
    const mod = structuredClone(source)
    mod.blueprint.entities[1].name = 'unknown-mod-chest'
    await transmit(page, 'load', { id: 'mod', blueprint: mod })
    expect((await reply(page, 'loaded', 'mod')).editable).toBe(false)
    await transmit(page, 'tool', { tool: 'deconstruct' })
    await page.mouse.click(view.x + 43.5 * view.scale, view.y + 18.5 * view.scale)
    await page.keyboard.press('b')
    await reply(page, 'open-library')
    await page.keyboard.press('Shift+n')
    await transmit(page, 'export', { id: 'protected' })
    expect((await reply(page, 'exported', 'protected')).blueprint).toEqual(mod)
})
test('site toolbar applies area tools to entities, wires and tiles, and exports a full PNG', async ({
    page,
    baseURL,
}) => {
    await open(page, baseURL, 'editor')
    const fixture = structuredClone(source)
    fixture.blueprint.entities.push({
        entity_number: 1001,
        name: 'transport-belt',
        position: { x: 52.5, y: 18.5 },
    })
    await transmit(page, 'load', { id: 'tools', blueprint: fixture })
    expect((await reply(page, 'loaded', 'tools')).editable).toBe(true)
    const view = await viewport(page)
    const pick = async (tool: string, from: [number, number], to = from) => {
        await transmit(page, 'tool', { tool })
        const child = page.frameLocator('iframe')
        await expect(child.locator('.workspace-input')).toHaveAttribute('data-tool', tool)
        await page.mouse.move(view.x + view.scale * from[0], view.y + view.scale * from[1])
        await page.mouse.down()
        await page.mouse.move(view.x + view.scale * to[0], view.y + view.scale * to[1], {
            steps: 4,
        })
        await page.mouse.up()
    }
    const result = async (id: string) => {
        await transmit(page, 'export', { id })
        const blueprint = (await reply(page, 'exported', id)).blueprint?.blueprint
        if (!blueprint) throw new Error('No exported blueprint')
        return blueprint
    }
    await pick('copy', [43.3, 18.4], [46.7, 20.6])
    await expect(page.frameLocator('iframe').locator('.workspace-input')).toHaveAttribute(
        'data-tool',
        'paste'
    )
    await page.mouse.click(view.x + view.scale * 49.5, view.y + view.scale * 21.5)
    const pasted = await result('pasted')
    expect(pasted.entities).toHaveLength(6)
    expect(pasted.wires).toHaveLength(2)
    expect(pasted.entities.filter(e => e.quality === 'uncommon')).toHaveLength(2)
    expect(pasted.tiles).toHaveLength(2)
    await transmit(page, 'tool', { tool: 'undo' })
    expect(await result('undo')).toEqual(fixture.blueprint)
    await transmit(page, 'tool', { tool: 'redo' })
    expect(await result('redo')).toEqual(pasted)

    await pick('blueprint', [43.3, 18.4], [46.7, 20.6])
    const selection = (await reply(page, 'selection-blueprint')).blueprint?.blueprint
    if (!selection) throw new Error('No selected blueprint')
    expect(selection.entities.map(e => e.entity_number).sort((a, b) => a - b)).toEqual([17, 203])
    expect(selection.wires).toHaveLength(1)
    const [first, connectorA, last, connectorB] = selection.wires[0]
    expect([first, last].sort((a, b) => a - b)).toEqual([17, 203])
    expect([connectorA, connectorB]).toEqual([2, 2])
    expect(selection.tiles).toEqual(fixture.blueprint.tiles)
    await pick('cut', [43.5, 20.5])
    expect((await result('cut')).tiles).toHaveLength(1)
    await page.mouse.click(view.x + view.scale * 45.5, view.y + view.scale * 20.5)
    expect((await result('tile-paste')).tiles).toContainEqual({
        name: 'stone-path',
        position: { x: 45, y: 20 },
    })
    await pick('deconstruct', [44.5, 21.5])
    expect((await result('red')).entities.some(e => e.entity_number === 901)).toBe(false)
    await pick('upgrade', [52.5, 18.5])
    expect((await result('green')).entities.find(e => e.entity_number === 1001)?.name).toBe(
        'fast-transport-belt'
    )
    await transmit(page, 'tool', { tool: 'upgrade' })
    await expect(page.frameLocator('iframe').locator('.workspace-input')).toHaveAttribute(
        'data-tool',
        'upgrade'
    )
    await page.mouse.click(view.x + view.scale * 52.5, view.y + view.scale * 18.5, {
        button: 'right',
    })
    expect((await result('green-reverse')).entities.find(e => e.entity_number === 1001)?.name).toBe(
        'transport-belt'
    )
    await transmit(page, 'image', { id: 'png' })
    await reply(page, 'image-result', 'png')
    const png = await page.evaluate(async () => {
        const blob = window.workspaceMessages.find(m => m.id === 'png')?.blob
        if (!blob) throw new Error('No PNG returned')
        const image = await createImageBitmap(blob)
        return { type: blob.type, w: image.width, h: image.height, bytes: blob.size }
    })
    expect(png.type).toBe('image/png')
    expect(png.bytes).toBeGreaterThan(100)
    expect(png.w).toBeGreaterThan(png.h)
    await transmit(page, 'zoom', { factor: 1.5 })
    await transmit(page, 'image', { id: 'zoomPng' })
    await reply(page, 'image-result', 'zoomPng')
    expect(
        await page.evaluate(async () => {
            const a = await window.workspaceMessages.find(m => m.id === 'png')?.blob?.arrayBuffer()
            const b = await window.workspaceMessages
                .find(m => m.id === 'zoomPng')
                ?.blob?.arrayBuffer()
            if (!a || !b) throw new Error('Missing PNG export')
            const actual = new Uint8Array(b)
            return (
                a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === actual[i])
            )
        })
    ).toBe(true)
})

test('hidden elevated rails leave buildings underneath selectable and number keys reach the site toolbar', async ({
    page,
    baseURL,
}) => {
    await open(page, baseURL, 'editor')
    const blueprint = {
        item: 'blueprint',
        version: source.blueprint.version,
        entities: [
            { entity_number: 1, name: 'iron-chest', position: { x: 0.5, y: 0.5 } },
            { entity_number: 2, name: 'elevated-straight-rail', position: { x: 1, y: 1 } },
        ],
    }
    await transmit(page, 'load', { id: 'raised', blueprint: { blueprint } })
    expect((await reply(page, 'loaded', 'raised')).editable).toBe(true)
    const view = await viewport(page)
    await transmit(page, 'tool', { tool: 'toggle-height' })
    await page.waitForFunction(() =>
        window.workspaceMessages.some(m => m.type === 'tool-state' && m.highEntities === false)
    )
    await transmit(page, 'tool', { tool: 'deconstruct' })
    await expect(page.frameLocator('iframe').locator('.workspace-input')).toHaveAttribute(
        'data-tool',
        'deconstruct'
    )
    await page.mouse.click(view.x + 0.5 * view.scale, view.y + 0.5 * view.scale)
    await transmit(page, 'export', { id: 'ground' })
    expect(
        (await reply(page, 'exported', 'ground')).blueprint?.blueprint.entities.map(
            e => e.entity_number
        )
    ).toEqual([2])
    await page.keyboard.press('1')
    expect((await reply(page, 'quick-slot')).index).toBe(0)
})

test('quality changes are undoable and the placement cursor uses the selected tier', async ({
    page,
    baseURL,
}) => {
    await open(page, baseURL, 'editor')
    await transmit(page, 'load', { id: 'quality', blueprint: source })
    expect((await reply(page, 'loaded', 'quality')).editable).toBe(true)
    const view = await viewport(page)
    const at = async (x: number, y: number) => {
        await page.mouse.move(view.x + view.scale * x, view.y + view.scale * y)
        await page.mouse.click(view.x + view.scale * x, view.y + view.scale * y)
    }
    await transmit(page, 'tool', { tool: 'set-quality', item: 'legendary' })
    await transmit(page, 'tool', { tool: 'apply-quality' })
    await expect(page.frameLocator('iframe').locator('.workspace-input')).toHaveAttribute(
        'data-tool',
        'apply-quality'
    )
    await at(44.5, 21.5)
    await transmit(page, 'export', { id: 'legendary' })
    const changed = (await reply(page, 'exported', 'legendary')).blueprint?.blueprint
    expect(changed?.entities.find(e => e.entity_number === 901)?.quality).toBe('legendary')
    expect(changed?.wires).toEqual(source.blueprint.wires)
    await transmit(page, 'tool', { tool: 'undo' })
    await transmit(page, 'export', { id: 'ordinary' })
    expect((await reply(page, 'exported', 'ordinary')).blueprint).toEqual(source)
    await transmit(page, 'tool', { tool: 'cycle-quality-down' })
    await transmit(page, 'tool', { tool: 'place', item: 'iron-chest' })
    await expect(page.frameLocator('iframe').locator('.workspace-input')).toHaveAttribute(
        'data-tool',
        ''
    )
    await at(45.5, 21.5)
    await transmit(page, 'export', { id: 'new-chest' })
    expect(
        (await reply(page, 'exported', 'new-chest')).blueprint?.blueprint.entities
    ).toContainEqual(
        expect.objectContaining({
            name: 'iron-chest',
            quality: 'epic',
            position: { x: 45.5, y: 21.5 },
        })
    )
})

test('a cold texture is painted before the host reports the preview loaded', async ({
    page,
    baseURL,
}) => {
    await open(page, baseURL, 'viewer')
    let release!: () => void
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    const texture = /\/graphics\/entity\/iron-chest\/iron-chest\.(png|basis)(\?|$)/
    await page.route(texture, async route => {
        await held
        await route.continue()
    })
    const requested = page.waitForRequest(texture)
    await transmit(page, 'load', { id: 'cold', blueprint: source })
    await requested
    try {
        // Give a premature load notification two browser frames to arrive.
        await page.evaluate(
            () =>
                new Promise<void>(resolve =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
                )
        )
        expect(
            await page.evaluate(() => window.workspaceMessages.some(m => m.type === 'loaded'))
        ).toBe(false)
    } finally {
        release()
    }
    expect((await reply(page, 'loaded', 'cold')).warnings).toEqual([])
})
