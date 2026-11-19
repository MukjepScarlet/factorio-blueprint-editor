import G from '../common/globals'
import type { IBlueprint, IPoint } from '../types'
import { Blueprint } from './Blueprint'
import { cursorQuality } from './cursorQuality'
import FD from './factorioData'
import type { Entity } from './Entity'
import { getFactorioVersion } from './factorioVersion'
import { Container } from 'pixi.js'
import { EntitySprite } from '../containers/EntitySprite'
import { TileContainer } from '../containers/TileContainer'
import { IllegalFlipError } from '../containers/PaintContainer'
import { PaintEntityContainer } from '../containers/PaintEntityContainer'
import util from '../common/util'

export type AreaTool = 'copy' | 'cut' | 'blueprint' | 'deconstruct' | 'upgrade' | 'apply-quality'
type ClipboardTransform = 'rotate' | 'reverseRotate' | 'flipHorizontal' | 'flipVertical'

/** Preserve couplers only when both cars are included, and translate their entity numbers. */
function stockSubset(rows: unknown[] | undefined, ids: Map<number, number>): unknown[] {
    return (rows ?? []).flatMap(row => {
        if (!row || typeof row !== 'object' || !('stock' in row) || typeof row.stock !== 'number')
            return []
        const stock = ids.get(row.stock)
        if (!stock) return []
        const back = 'back' in row && typeof row.back === 'number' ? ids.get(row.back) : undefined
        const front =
            'front' in row && typeof row.front === 'number' ? ids.get(row.front) : undefined
        return front || back ? [{ ...row, stock, front, back }] : []
    })
}

export class WorkspaceTools {
    private clipboard?: Blueprint
    private readonly copies: Blueprint[] = []
    private copyIndex = 0
    private ghost?: Container
    private previewPoint?: IPoint

    public get hasClipboard(): boolean {
        return this.clipboard !== undefined
    }

    public toggleRailLayer(): boolean {
        const paint = G.BPC.paintContainer
        return paint instanceof PaintEntityContainer && paint.toggleRailLayer()
    }

    public removePoleCables(): boolean {
        const pole = G.BPC.hoverContainer?.entity
        if (pole?.type !== 'electric-pole' || G.BPC.paintContainer) return false
        const wires = G.bp.wireConnections
        const all = wires.getEntityConnections(pole.entityNumber)
        // Factorio's first gesture disconnects power, the next disconnects circuit signals.
        const copper = all.filter(connection => connection.color === 'copper')
        const selected = copper.length ? copper : all
        if (!selected.length) return false
        G.bp.history.transaction('Disconnect pole cables', () => {
            for (const connection of selected) wires.remove(connection)
        })
        return true
    }

    public clearCursor(): void {
        this.clearPreview()
        G.BPC.escape()
        G.BPC.paintContainer?.destroy()
    }

    public clearPreview(): void {
        this.ghost?.destroy({ children: true })
        this.ghost = undefined
        this.previewPoint = undefined
    }

    private showCopy(blueprint: Blueprint): void {
        const point = this.previewPoint
        this.clearPreview()
        this.clipboard = blueprint
        if (point) this.previewPaste(point)
    }

    public cycleClipboard(delta: number): boolean {
        if (!this.copies.length) return false
        this.copyIndex =
            (this.copyIndex + (delta % this.copies.length) + this.copies.length) %
            this.copies.length
        this.showCopy(this.copies[this.copyIndex])
        return true
    }

    public transformClipboard(action: ClipboardTransform): boolean {
        const source = this.clipboard
        if (!source) return false
        const raw = source.serialize(true)
        const flipping = action === 'flipHorizontal' || action === 'flipVertical'
        try {
            // Work on detached copies so a single non-flippable member rejects the whole stamp.
            raw.entities = source.entities.size
                ? source.entities.valuesArray().map(entity => {
                      const copy = flipping
                          ? entity.getFlippedCopy(action === 'flipVertical')
                          : entity.getRotatedCopy(action === 'reverseRotate')
                      const data = copy.serialize()
                      if (entity.orientation !== undefined) {
                          const heading = entity.orientation
                          const turned = flipping
                              ? (action === 'flipVertical' ? 0.5 : 0) - heading
                              : heading + (action === 'rotate' ? 0.25 : -0.25)
                          data.orientation = (turned + 1) % 1
                      }
                      return data
                  })
                : undefined
        } catch (error) {
            if (error instanceof IllegalFlipError) return false
            throw error
        }
        raw.tiles = source.tiles.valuesArray().map(tile => {
            const center = flipping
                ? {
                      x: action === 'flipHorizontal' ? -tile.x : tile.x,
                      y: action === 'flipVertical' ? -tile.y : tile.y,
                  }
                : util.rotatePointBasedOnDir({ x: tile.x, y: tile.y }, action === 'rotate' ? 4 : 12)
            return {
                name: tile.name,
                position: { x: Math.floor(center.x), y: Math.floor(center.y) },
            }
        })
        this.showCopy(new Blueprint(raw))
        return true
    }

    private pasteOrigin(at: IPoint): IPoint {
        const offset = {
            x: Math.floor(at.x) + G.bp.importOffset.x,
            y: Math.floor(at.y) + G.bp.importOffset.y,
        }
        const copiedRail = this.clipboard?.getFirstRailRelatedEntityPos()
        const destinationRail = G.bp.getFirstRailRelatedEntityPos()
        if (copiedRail && destinationRail) {
            offset.x += Math.abs((copiedRail.x + offset.x - destinationRail.x) % 2)
            offset.y += Math.abs((copiedRail.y + offset.y - destinationRail.y) % 2)
        }
        return offset
    }

    public previewPaste(at: IPoint): void {
        const source = this.clipboard
        if (!source) return
        this.previewPoint = at
        if (!this.ghost) {
            const container = new Container()
            container.eventMode = 'none'
            container.alpha = 0.6
            for (const t of source.tiles.valuesArray()) {
                container.addChild(...TileContainer.generateSprites(t.name, { x: 0, y: 0 }, [t]))
            }
            const sprites = source.entities
                .valuesArray()
                .flatMap(e =>
                    EntitySprite.getParts(
                        e,
                        { x: e.position.x * 32, y: e.position.y * 32 },
                        source.entityPositionGrid
                    )
                )
            sprites.sort(EntitySprite.compareFn)
            if (sprites.length) container.addChild(...sprites)
            G.BPC.addChild(container)
            this.ghost = container
        }
        const p = this.pasteOrigin(at)
        this.ghost.position.set(p.x * 32, p.y * 32)
    }

    public chooseItem(item: string): void {
        G.BPC.spawnPaintContainer(item)
    }

    public inventory(onChoose?: (name: string) => void): void {
        G.UI.createInventory(
            'Inventory',
            undefined,
            onChoose ?? G.BPC.spawnPaintContainer.bind(G.BPC)
        )
    }

    public select(
        tool: AreaTool,
        from: IPoint,
        to: IPoint,
        source: IBlueprint,
        downgrade = false
    ): { count: number; blueprint?: IBlueprint } {
        const bp = G.bp
        const x = Math.floor(Math.min(from.x, to.x)) + bp.importOffset.x
        const y = Math.floor(Math.min(from.y, to.y)) + bp.importOffset.y
        const w = Math.floor(Math.max(from.x, to.x)) - Math.floor(Math.min(from.x, to.x)) + 1
        const h = Math.floor(Math.max(from.y, to.y)) - Math.floor(Math.min(from.y, to.y)) + 1
        const entities = bp.entityPositionGrid
            .getEntitiesInArea({ x: x + w / 2, y: y + h / 2, w, h })
            .filter(e => G.BPC.isSelectableEntity(e))
        if (tool === 'apply-quality') {
            bp.history.transaction('Change selection quality', () => {
                for (const entity of entities) entity.quality = cursorQuality.blueprintValue
            })
            return { count: entities.length }
        }
        const tiles = bp.tiles
            .valuesArray()
            .filter(t => t.x >= x && t.x < x + w && t.y >= y && t.y < y + h)
        if (tool === 'upgrade') {
            let count = 0
            const previous = downgrade
                ? new Map(
                      Object.values(FD.entities)
                          .filter(proto => proto.next_upgrade)
                          .map(proto => [proto.next_upgrade, proto.name])
                  )
                : undefined
            bp.history.transaction(downgrade ? 'Downgrade selection' : 'Upgrade selection', () => {
                for (const e of entities) {
                    const next = previous ? previous.get(e.name) : e.entityData.next_upgrade
                    if (!next || !FD.entities[next]) continue
                    const connections = bp.wireConnections.getEntityConnections(e.entityNumber)
                    const replacement = { ...e.serialize(), name: next }
                    bp.removeEntity(e)
                    bp.createEntity(replacement)
                    for (const wire of connections) bp.wireConnections.create(wire)
                    ++count
                }
            })
            return { count }
        }
        const count = entities.length + tiles.length
        if (!count) return { count }
        const ids = new Map(entities.map(e => [e.entityNumber, e.entityNumber]))
        let blueprint: IBlueprint | undefined
        if (tool !== 'deconstruct') {
            // Read the parent's source-preserving snapshot for entities. The model also handles
            // legacy imports, whose entity settings must be encoded for the current map version.
            const bases =
                source.version >= getFactorioVersion(2, 0, 0) ? source : bp.serialize(true)
            const tileKeys = new Set(
                tiles.map(
                    t =>
                        Math.floor(t.x) -
                        Math.floor(bp.importOffset.x) +
                        ',' +
                        (Math.floor(t.y) - Math.floor(bp.importOffset.y))
                )
            )
            const stock = stockSubset(bases.stock_connections, ids)
            blueprint = {
                item: 'blueprint',
                version: getFactorioVersion(),
                icons: [],
                entities: entities.length
                    ? bases.entities?.filter(e => ids.has(e.entity_number))
                    : undefined,
                tiles: bases.tiles?.filter(t => tileKeys.has(t.position.x + ',' + t.position.y)),
                wires: bases.wires?.filter(w => ids.has(w[0]) && ids.has(w[2])),
                schedules: bases.schedules?.flatMap(s => {
                    const locomotives = s.locomotives.filter(id => ids.has(id))
                    return locomotives.length ? [{ ...s, locomotives }] : []
                }),
                stock_connections: stock.length ? stock : undefined,
                parameters: bases.parameters,
            }
            if (tool === 'cut' || tool === 'copy') {
                const copy = new Blueprint(structuredClone(blueprint))
                this.showCopy(copy)
                this.copies.unshift(copy)
                if (this.copies.length > 20) this.copies.pop()
                this.copyIndex = 0
            }
        }
        if (tool === 'deconstruct' || tool === 'cut') {
            bp.history.transaction('Remove selection', () => {
                bp.removeEntities(entities)
                bp.removeTiles(tiles.map(t => ({ x: t.x, y: t.y })))
            })
        }
        return { count, blueprint }
    }

    public paste(at: IPoint, mode: 'normal' | 'force' | 'super' = 'normal'): boolean {
        const source = this.clipboard
        if (!source) return false
        const bp = G.bp
        const offset = this.pasteOrigin(at)
        const entities = source.entities.valuesArray()
        const target = (p: IPoint) => ({ x: p.x + offset.x, y: p.y + offset.y })
        // Check the entire stamp against the original grid before making any changes.
        // Rails and other multi-layer entities can overlap each other within a valid stamp.
        const blockers = new Set<Entity>()
        const placeable: Entity[] = []
        for (const e of entities) {
            const p = target(e.position)
            if (!bp.entityPositionGrid.isAreaAvailable(e.name, p, e.direction)) {
                if (mode === 'normal') return false
                if (mode === 'force') continue
                for (const other of bp.entityPositionGrid.placementBlockers(e.name, p, e.direction))
                    blockers.add(other)
            }
            placeable.push(e)
        }
        if (!placeable.length && !source.tiles.size) return false
        bp.history.transaction('Paste selection', () => {
            if (blockers.size) bp.removeEntities([...blockers])
            const remap = new Map<number, number>()
            for (const e of placeable) {
                const copy = bp.createEntity({
                    ...e.serialize(),
                    entity_number: undefined,
                    position: target(e.position),
                })
                remap.set(e.entityNumber, copy.entityNumber)
                if (e.schedule) copy.schedule = structuredClone(e.schedule)
            }
            bp.wireConnections.wirePastedEntities(source.wireConnections, remap)
            const stock = stockSubset(source.stockConnections, remap)
            if (stock.length) bp.setStockConnections([...(bp.stockConnections ?? []), ...stock])
            for (const t of source.tiles.valuesArray()) bp.createTiles(t.name, [target(t)])
        })
        return true
    }
}
