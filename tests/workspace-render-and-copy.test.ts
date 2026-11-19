import { readFileSync } from 'node:fs'
import { beforeAll, expect, it, vi } from 'vite-plus/test'
import { Blueprint } from '../packages/editor/src/core/Blueprint'
import { loadData } from '../packages/editor/src/core/factorioData'
import { getSpriteData } from '../packages/editor/src/core/spriteDataBuilder'
import { EntitySprite } from '../packages/editor/src/containers/EntitySprite'
import { WorkspaceTools } from '../packages/editor/src/core/workspaceTools'
import G from '../packages/editor/src/common/globals'

beforeAll(() => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
        loadData(readFileSync('packages/exporter/data/output/data.json', 'utf8'))
    } finally {
        log.mockRestore()
    }
})

it('draws the pump body and glass in all four facings, including the offshore pump legs', () => {
    for (const [index, dir] of ['north', 'east', 'south', 'west'].entries()) {
        const layers = (name: string) =>
            getSpriteData(EntitySprite.getDrawData({ name, direction: index * 4 })).map(
                l => l.filename
            )
        expect(layers('pump')).toContain('__base__/graphics/entity/pump/pump-' + dir + '.png')
        expect(layers('pump')).toContain('__base__/graphics/entity/pump/pump-' + dir + '-glass.png')
        const capitalized = dir.charAt(0).toUpperCase() + dir.slice(1)
        expect(layers('offshore-pump')).toContain(
            '__base__/graphics/entity/offshore-pump/offshore-pump_' + capitalized + '-legs.png'
        )
    }
})

it('cycles the original stamps and transforms their entities, wires and ground tiles together', () => {
    const bp = new Blueprint({
        version: 2 ** 49,
        item: 'blueprint',
        entities: [
            {
                entity_number: 1,
                name: 'small-electric-pole',
                position: { x: 0.5, y: 0.5 },
                quality: 'rare',
            },
            { entity_number: 2, name: 'small-electric-pole', position: { x: 2.5, y: 0.5 } },
            { entity_number: 3, name: 'train-stop', position: { x: 8, y: 8 }, station: 'North' },
        ],
        wires: [[1, 5, 2, 5]],
        tiles: [{ name: 'stone-path', position: { x: 0, y: 1 } }],
    })
    const tools = new WorkspaceTools()
    Object.assign(G, { bp, BPC: { isSelectableEntity: () => true } })
    const source = bp.serialize(true)
    expect(tools.cycleClipboard(1)).toBe(false)
    tools.select('copy', { x: 0, y: 0 }, { x: 3, y: 2 }, source)
    tools.select('copy', { x: 7, y: 7 }, { x: 9, y: 9 }, source)
    expect(tools.transformClipboard('flipHorizontal')).toBe(false)
    expect(tools.paste({ x: 21, y: 11 })).toBe(true)
    expect(bp.serialize(true).entities?.filter(e => e.station === 'North')).toHaveLength(2)
    expect(tools.cycleClipboard(1)).toBe(true)
    expect(tools.transformClipboard('rotate')).toBe(true)
    expect(tools.paste({ x: 30, y: 20 })).toBe(true)
    const rotated = bp.serialize(true)
    const added = rotated.entities?.filter(e => e.position.x > 25)
    expect(added).toHaveLength(2)
    const [first, second] = added || []
    expect(first.quality).toBe('rare')
    expect(first.position.x).toBe(second.position.x)
    expect(second.position.y - first.position.y).toBe(2)
    expect(rotated.wires).toHaveLength(2)
    expect(rotated.tiles).toContainEqual({
        name: 'stone-path',
        position: { x: Math.floor(first.position.x) - 1, y: Math.floor(first.position.y) },
    })
    expect(tools.transformClipboard('reverseRotate')).toBe(true)
    expect(tools.transformClipboard('flipVertical')).toBe(true)
    expect(tools.paste({ x: 42, y: 20 })).toBe(true)
    const flipped = bp.serialize(true)
    const [rare] = flipped.entities?.filter(e => e.position.x > 36 && e.quality === 'rare') || []
    expect(flipped.tiles).toContainEqual({
        name: 'stone-path',
        position: { x: Math.floor(rare.position.x), y: Math.floor(rare.position.y) - 1 },
    })
})

it('force-pastes clear parts; super-forcing only removes blockers on the affected rail layer', () => {
    const bp = new Blueprint({
        version: 2 ** 49,
        item: 'blueprint',
        entities: [
            { entity_number: 1, name: 'wooden-chest', position: { x: 0.5, y: 0.5 } },
            { entity_number: 2, name: 'wooden-chest', position: { x: 2.5, y: 0.5 } },
        ],
    })
    const tools = new WorkspaceTools()
    Object.assign(G, { bp, BPC: { isSelectableEntity: () => true } })
    tools.select('copy', { x: 0, y: 0 }, { x: 3, y: 0 }, bp.serialize(true))
    expect(tools.paste({ x: 20, y: 20 })).toBe(true)
    const template = bp.entities.valuesArray().filter(e => e.entityNumber > 2)
    const [left, right] = template.map(e => ({ x: e.position.x + 10, y: e.position.y }))
    const obstacle = bp.createEntity({ name: 'steel-chest', position: left })
    const rail = bp.createEntity({
        name: 'elevated-straight-rail',
        position: { x: Math.floor(left.x) + 1, y: Math.floor(left.y) + 1 },
    })
    expect(tools.paste({ x: 30, y: 20 })).toBe(false)
    expect(tools.paste({ x: 30, y: 20 }, 'force')).toBe(true)
    expect(bp.entities.has(obstacle.entityNumber)).toBe(true)
    expect(
        bp.entities
            .valuesArray()
            .some(
                e =>
                    e.name === 'wooden-chest' &&
                    e.position.x === right.x &&
                    e.position.y === right.y
            )
    ).toBe(true)
    const undoTarget = bp.serialize(true)
    expect(tools.paste({ x: 30, y: 20 }, 'super')).toBe(true)
    expect(bp.entities.has(rail.entityNumber)).toBe(true)
    expect(bp.entities.has(obstacle.entityNumber)).toBe(false)
    bp.history.undo()
    const restored = bp.serialize(true)
    restored.entities?.sort((a, b) => a.entity_number - b.entity_number)
    expect(restored).toEqual(undoTarget)
})

it('disconnects the selected pole in the same power-then-circuit order as the game', () => {
    const bp = new Blueprint({
        version: 2 ** 49,
        item: 'blueprint',
        entities: [
            { entity_number: 1, name: 'small-electric-pole', position: { x: 0.5, y: 0.5 } },
            { entity_number: 2, name: 'small-electric-pole', position: { x: 2.5, y: 0.5 } },
        ],
        wires: [
            [1, 5, 2, 5],
            [1, 1, 2, 1],
        ],
    })
    Object.assign(G, { bp, BPC: { hoverContainer: { entity: bp.entities.get(1) } } })
    const tools = new WorkspaceTools()
    expect(tools.removePoleCables()).toBe(true)
    expect(bp.wireConnections.getEntityConnections(1).map(c => c.color)).toEqual(['red'])
    expect(tools.removePoleCables()).toBe(true)
    expect(bp.wireConnections.getEntityConnections(1)).toHaveLength(0)
    expect(tools.removePoleCables()).toBe(false)
})

it('removes orphaned train schedules and couplers and restores them with the replaced stock on undo', () => {
    const bp = new Blueprint({
        version: 2 ** 49,
        item: 'blueprint',
        entities: [
            { entity_number: 1, name: 'locomotive', position: { x: 1, y: 1 } },
            { entity_number: 2, name: 'cargo-wagon', position: { x: 1, y: 8 } },
        ],
        schedules: [
            { locomotives: [1], schedule: { records: [{ station: 'Mine', wait_conditions: [] }] } },
        ],
        stock_connections: [
            { stock: 1, back: 2 },
            { stock: 2, front: 1 },
        ],
    })
    const original = bp.serialize(true)
    const locomotive = bp.entities.get(1)
    if (!locomotive) throw new Error('Fixture locomotive was not imported')
    bp.removeEntities([locomotive])
    expect(bp.serialize(true).schedules).toBeUndefined()
    expect(bp.serialize(true).stock_connections).toEqual([])
    bp.history.undo()
    expect(bp.serialize(true).schedules).toEqual(original.schedules)
    expect(bp.serialize(true).stock_connections).toEqual(original.stock_connections)
})
