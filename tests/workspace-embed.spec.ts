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
    await page.keyboard.press('Shift+n')
    await transmit(page, 'export', { id: 'protected' })
    expect((await reply(page, 'exported', 'protected')).blueprint).toEqual(mod)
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
