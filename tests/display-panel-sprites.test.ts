import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vite-plus/test'
import { EntitySprite } from '../packages/editor/src/containers/EntitySprite'
import type { ISignal } from '../packages/editor/src/types'
import { loadData } from '../packages/editor/src/core/factorioData'
import { getSpriteData } from '../packages/editor/src/core/spriteDataBuilder'

const character = '__core__/graphics/icons/entity/character.png'
const panel = '__base__/graphics/entity/display-panel/display-panel.png'
const shadow = '__base__/graphics/entity/display-panel/display-panel-shadow.png'
const tree = '__base__/graphics/icons/tree-01.png'
const cross = '__core__/graphics/cancel.png'
const nauvis = '__base__/graphics/icons/nauvis.png'

beforeAll(() => {
    // CI uses the small subset needed here. Supplying an actual game dump
    // exercises the same assertions against the exporter as well.
    const filename = process.env.FBE_TEST_GAME_DATA
    loadData(
        filename
            ? readFileSync(filename, 'utf8')
            : JSON.stringify({
                  entities: {
                      'display-panel': {
                          name: 'display-panel',
                          type: 'display-panel',
                          sprites: {
                              north: { layers: [{ filename: panel }, { filename: shadow }] },
                          },
                      },
                  },
                  entitySignalIcons: {
                      character: { icon: character },
                      'tree-dying-proxy': { icons: [{ icon: tree }, { icon: cross }] },
                  },
                  signalIcons: { nauvis: { signalType: 'space-location', icon: nauvis } },
                  items: {},
                  fluids: {},
                  signals: {},
                  recipes: {},
                  tiles: {},
                  inventoryLayout: [],
              })
    )
})

function layers(icon?: ISignal) {
    const entity = { name: 'display-panel', displayPanelIcon: icon }
    return getSpriteData(EntitySprite.getDrawData(entity)).map(layer => layer.filename)
}

it('overlays a non-placeable character, a layered signal, and a Space Age signal', () => {
    expect(layers({ type: 'entity', name: 'character' })).toEqual([panel, shadow, character])
    expect(layers({ type: 'entity', name: 'tree-dying-proxy' })).toEqual([
        panel,
        shadow,
        tree,
        cross,
    ])
    expect(layers({ type: 'space-location', name: 'nauvis' })).toEqual([panel, shadow, nauvis])
})

it('keeps the original panel when a signal is missing or belongs to a different namespace', () => {
    for (const icon of [
        { type: 'entity', name: 'unknown-mod-entity' },
        { type: 'quality', name: 'nauvis' },
        { type: 'fluid', name: 'character' },
        { type: 'item' },
    ] as ISignal[]) {
        expect(layers(icon)).toEqual([panel, shadow])
    }
})
