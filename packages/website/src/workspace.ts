import { isMobile } from 'pixi.js'
import {
    Blueprint,
    Book,
    Editor,
    decodeBlueprintObject,
    getAndClearLoadWarnings,
    packBlueprintJson,
    unpackBlueprintString,
    waitForBlueprintTextures,
    settleRequestedTextures,
    editorLanguage,
    cursorQuality,
    type AreaTool,
} from '@fbe/editor'
import './workspace.css'
import { WorkshopPreferences } from './workshopPreferences'

const channel = 'factorio-workspace'
const text = (en: string, zh: string): string => (editorLanguage() === 'en' ? en : zh)
type Wrapped = { blueprint: ReturnType<Blueprint['serialize']> }
type Fields = Record<string, unknown>
type Position = { x: number; y: number }

function object(value: unknown): value is Fields {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

function send(type: string, fields: Fields = {}): void {
    window.parent.postMessage({ channel, type, ...fields }, window.location.origin)
}

// Only apply changes made in the editor. Keep untouched values exactly as the
// game wrote them, including newer fields omitted by the editor's projection.
function applyEdits(source: unknown, before: unknown, after: unknown, field = ''): unknown {
    if (JSON.stringify(before) === JSON.stringify(after)) return source
    if (Array.isArray(after) && Array.isArray(before) && Array.isArray(source)) {
        const identity = (entry: unknown): unknown => {
            if (!object(entry)) return
            if (field === 'entities') return entry.entity_number
            if (field === 'icons') return entry.index
            if (field === 'tiles' && object(entry.position))
                return entry.position.x + ',' + entry.position.y
        }
        if (field === 'entities' || field === 'tiles' || field === 'icons') {
            const originals = new Map(source.map(entry => [identity(entry), entry]))
            const defaults = new Map(before.map(entry => [identity(entry), entry]))
            return after.map(entry => {
                const key = identity(entry)
                return originals.has(key)
                    ? applyEdits(originals.get(key), defaults.get(key), entry)
                    : entry
            })
        }
    }
    if (!object(before) || !object(after) || !object(source)) return after
    const merged = { ...source }
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (!Object.hasOwn(after, key)) Reflect.deleteProperty(merged, key)
        else {
            const value = applyEdits(source[key], before[key], after[key], key)
            if (value === undefined) Reflect.deleteProperty(merged, key)
            else
                Object.defineProperty(merged, key, {
                    value,
                    enumerable: true,
                    writable: true,
                    configurable: true,
                })
        }
    }
    return merged
}

// serialize() includes optional properties set to undefined. Drop those at
// this boundary just as a real exported game JSON would.
function snapshot(bp: Blueprint): Wrapped['blueprint'] {
    return JSON.parse(JSON.stringify(bp.serialize(true)))
}

function explainWarning(warning: string): string {
    if (editorLanguage() === 'en') return warning
    if (warning.startsWith('Blueprint had validation warnings'))
        return '蓝图中有编辑器尚未识别的字段，当前显示为只读。'
    const names = warning.match(/^Skipped (\d+) unknown (entit(?:y|ies)|tiles?): (.*)$/)
    if (names)
        return `未收录的${names[2].startsWith('entit') ? '实体' : '地砖'}（${names[1]} 种）：${names[3]}`
    if (warning.includes('entity number')) return '部分实体编号无效或重复，已保护原始数据。'
    if (warning.includes('missing entit')) return '部分接线的实体不存在，已保护原始数据。'
    return warning
}

export class Workspace {
    static fromLocation(editor: Editor): Workspace | undefined {
        const mode = new URLSearchParams(location.search).get('embed')
        if (parent === window || (mode !== 'viewer' && mode !== 'editor')) return
        return new Workspace(editor, mode)
    }
    readonly viewer: boolean
    private readonly input: HTMLDivElement
    private loadId?: unknown
    private original?: Wrapped
    private model?: Blueprint
    private baseline?: Wrapped['blueprint']
    private detachHistory?: () => void
    private loadModel?: (value: Blueprint) => Promise<void>
    private readOnly = true
    private fitScale = 1
    private previousView = ''
    private entities = true
    private tiles = true
    private queue = Promise.resolve()
    private tool: AreaTool | 'paste' | null = null
    private highEntities = true
    private preferences = new WorkshopPreferences()
    private selectionBox = document.createElement('div')
    private drag?: {
        point: Position
        id: number
        downgrade: boolean
        placement: 'normal' | 'force' | 'super'
    }
    private readonly editingPage: boolean
    private readonly fullScreenHUD: boolean

    private constructor(
        private editor: Editor,
        mode: 'viewer' | 'editor'
    ) {
        this.viewer = mode === 'viewer' || !!isMobile.any
        this.editingPage = mode === 'editor'
        this.fullScreenHUD =
            this.editingPage && new URLSearchParams(location.search).get('shell') === 'foundry'
        document.documentElement.classList.add('workspace', 'workspace-readonly')
        this.input = document.createElement('div')
        this.input.className = 'workspace-input'
        this.input.tabIndex = 0
        this.input.setAttribute('aria-label', text('Blueprint canvas', '蓝图画布'))
        document.body.append(this.input)
        this.selectionBox.className = 'workspace-marquee'
        this.input.append(this.selectionBox)
        this.bindGestures()
        // BlueprintContainer, settings, paste and customizable editor hotkeys
        // all have their own event handlers. The viewer receives only camera
        // events; the same guard applies to a protected document in edit mode.
        const guard = (event: Event): void => {
            if (this.readOnly && !(event instanceof KeyboardEvent && event.key === 'Tab')) {
                event.stopImmediatePropagation()
                event.preventDefault()
            }
        }
        window.addEventListener(
            'wheel',
            e => {
                this.preferences.interruptTap()
                if (!this.editingPage || !this.preferences.bindings.size || !this.model) return
                const ids = this.preferences.match(e)
                const action = ids.find(id => !id.startsWith('@'))
                if (
                    this.editor.openDialogCount &&
                    !(
                        this.editor.inventoryOpen &&
                        (action === 'cycle-quality-up' || action === 'cycle-quality-down')
                    )
                )
                    return
                if (action) this.runShortcut(action, e)
                e.preventDefault()
                e.stopImmediatePropagation()
            },
            { capture: true, passive: false }
        )
        window.addEventListener(
            'pointerdown',
            e => {
                this.preferences.interruptTap()
                if (!this.editingPage || !this.model || this.editor.openDialogCount) return
                const action = this.preferences.match(e).find(id => !id.startsWith('@'))
                if (action && this.runShortcut(action)) {
                    e.preventDefault()
                    e.stopImmediatePropagation()
                }
            },
            true
        )
        window.addEventListener('blur', () => this.preferences.interruptTap())
        window.addEventListener(
            'keyup',
            e => {
                if (
                    this.preferences.releaseModifier(e) &&
                    !this.readOnly &&
                    !this.editor.openDialogCount
                )
                    this.useTool('alt-mode')
            },
            true
        )
        window.addEventListener(
            'keydown',
            e => {
                if (
                    !this.editingPage ||
                    !this.loadModel ||
                    this.editor.openDialogCount ||
                    e.target instanceof HTMLInputElement ||
                    e.target instanceof HTMLTextAreaElement
                )
                    return
                if (this.preferences.bindings.size) {
                    this.preferences.pressModifier(e)
                    for (const action of this.preferences.match(e)) {
                        if (
                            action === 'alt-mode' &&
                            /^(Alt|Shift|Control)(Left|Right)$/.test(e.code)
                        )
                            return
                        if (e.repeat && !action.startsWith('@')) {
                            e.preventDefault()
                            return
                        }
                        if (this.runShortcut(action, e)) {
                            e.preventDefault()
                            e.stopImmediatePropagation()
                            return
                        }
                    }
                    return
                }
                const mod = e.ctrlKey || e.metaKey
                const plain = !mod && !e.shiftKey && !e.altKey
                if (plain && e.code === 'KeyB') {
                    e.preventDefault()
                    e.stopImmediatePropagation()
                    send('open-library')
                    return
                }
                if (this.readOnly) return
                if (plain && /^Digit[0-9]$/.test(e.code)) {
                    e.preventDefault()
                    e.stopImmediatePropagation()
                    send('quick-slot', { index: (Number(e.code.slice(-1)) + 9) % 10 })
                    return
                }
                const command =
                    mod && !e.shiftKey && !e.altKey
                        ? ({ KeyC: 'copy', KeyX: 'cut', KeyV: 'paste' } as Record<string, string>)[
                              e.code
                          ]
                        : e.code === 'Escape' && this.tool
                          ? 'cancel'
                          : undefined
                if (!command) return
                e.preventDefault()
                e.stopImmediatePropagation()
                try {
                    this.useTool(command)
                } catch (error) {
                    this.toolState(String(error))
                }
            },
            true
        )
        for (const type of ['keydown', 'keyup', 'paste', 'cut', 'drop', 'beforeinput']) {
            window.addEventListener(type, guard, true)
        }
    }

    ready(loadModel: (value: Blueprint) => Promise<void>): void {
        this.loadModel = loadModel
        cursorQuality.on('change', () => this.toolState())
        this.editor.useWorkspaceHUD()
        this.editor.setWorkspaceReadOnly(true)
        const configure = (values: unknown, bindings: unknown): void => {
            this.preferences.configure(
                this.editor,
                values,
                bindings,
                this.editingPage && !this.viewer
            )
            if (this.editingPage) send('settings-info', { modules: this.preferences.modules() })
        }
        window.addEventListener('foundry-preferences', event => {
            const data: unknown = (event as CustomEvent<unknown>).detail
            if (object(data)) configure(data.values, data.bindings)
        })
        window.addEventListener('message', event => {
            const m = event.data
            if (
                event.origin !== location.origin ||
                event.source !== parent ||
                !object(m) ||
                m.channel !== channel
            )
                return
            this.queue = this.queue
                .then(async () => {
                    switch (m.type) {
                        case 'preferences':
                            configure(m.values, m.bindings)
                            break
                        case 'load': {
                            const warnings = await this.load(m.blueprint)
                            this.loadId = m.id
                            send('loaded', { id: m.id, warnings, editable: !this.readOnly })
                            this.publishView()
                            break
                        }
                        case 'export':
                            send('exported', { id: m.id, blueprint: this.value() })
                            break
                        case 'tool':
                            if (typeof m.tool === 'string') this.useTool(m.tool, m.item)
                            break
                        case 'quickbar-pick': {
                            const slotAddress = m.slotAddress
                            if (
                                !this.model ||
                                this.readOnly ||
                                this.editor.openDialogCount ||
                                typeof slotAddress !== 'number' ||
                                !Number.isInteger(slotAddress) ||
                                slotAddress < 0 ||
                                slotAddress >= 100
                            )
                                break
                            this.useTool('cancel')
                            this.editor.workspaceTools.inventory(slotItem => {
                                send('tool-state', { slotAddress, slotItem })
                            })
                            break
                        }
                        case 'image': {
                            if (!this.model || this.model.isEmpty())
                                throw new Error(
                                    text('This blueprint is empty.', '蓝图中没有可导出的图像。')
                                )
                            await settleRequestedTextures()
                            this.editor.workspaceTools.clearPreview()
                            const blob = await this.editor.getPicture(undefined, true)
                            send('image-result', { id: m.id, blob })
                            break
                        }
                        case 'zoom':
                            if (
                                typeof m.factor === 'number' &&
                                m.factor > 0 &&
                                Number.isFinite(m.factor)
                            ) {
                                this.editor.zoomAt(m.factor, innerWidth / 2, innerHeight / 2)
                            }
                            break
                        case 'fit':
                            this.editor.fitWorkspace(this.fullScreenHUD)
                            this.fitScale = this.editor.workspaceViewport.scale
                            break
                        case 'layers':
                            this.entities = m.entities !== false
                            this.tiles = m.tiles !== false
                            this.editor.showWorkspaceLayers(this.entities, this.tiles)
                            break
                    }
                })
                .catch(err => this.fail(err, m.id))
        })
        const update = (): void => {
            if (this.model) this.publishView()
            requestAnimationFrame(update)
        }
        requestAnimationFrame(update)
        send('ready')
    }

    fail(error: unknown, id?: unknown): void {
        const message = error instanceof Error ? error.message : String(error)
        send('error', { id, message })
    }

    private publishView(): void {
        const view = this.editor.workspaceViewport
        const zoom = view.scale / this.fitScale
        const key = [view.x, view.y, view.scale, zoom].join(',')
        if (key === this.previousView) return
        this.previousView = key
        send('viewport', { ...view, zoom })
    }

    private async load(value: unknown, replacing = false): Promise<string[]> {
        if (!object(value) || !object(value.blueprint) || !this.loadModel) {
            throw new Error(text('Choose a blueprint in this book.', '请选择蓝图簿中的一张蓝图。'))
        }
        const original = value as Wrapped
        const model = decodeBlueprintObject(original)
        if (model instanceof Book)
            throw new Error(text('Choose a blueprint in this book.', '请选择蓝图簿中的一张蓝图。'))
        const warnings = getAndClearLoadWarnings().map(explainWarning)
        if (model.skippedWires)
            warnings.push(
                text(
                    'Some wires cannot be displayed. The original blueprint is protected.',
                    '部分接线无法呈现，已保护原始蓝图。'
                )
            )
        if (replacing && warnings.length)
            throw new Error(
                text(
                    'Unsupported content in the new blueprint. The current blueprint was kept.',
                    '新蓝图包含未支持的内容，已保留当前蓝图。'
                )
            )
        const previousReadOnly = this.readOnly
        this.readOnly = true
        this.editor.setWorkspaceReadOnly(true)
        document.documentElement.classList.add('workspace-readonly')
        const display = this.loadModel
        try {
            const missing = await waitForBlueprintTextures(async () => {
                await display(model)
                this.editor.fitWorkspace(this.fullScreenHUD)
            })
            if (missing.length)
                warnings.push(
                    text(
                        `${missing.length} textures failed to load. Refresh to retry.`,
                        `有 ${missing.length} 张游戏贴图未能加载，请刷新后重试。`
                    )
                )
        } catch (error) {
            this.readOnly = previousReadOnly
            this.editor.setWorkspaceReadOnly(this.readOnly)
            document.documentElement.classList.toggle('workspace-readonly', this.readOnly)
            throw error
        }
        this.detachHistory?.()
        this.original = original
        this.model = model
        this.readOnly = this.viewer || warnings.length > 0
        this.baseline = this.readOnly ? undefined : snapshot(model)
        this.editor.setWorkspaceReadOnly(this.readOnly)
        this.editor.showWorkspaceLayers(this.entities, this.tiles)
        this.editor.setTallVisibility(this.highEntities)
        this.setTool(null)
        document.documentElement.classList.toggle('workspace-readonly', this.readOnly)
        this.fitScale = this.editor.workspaceViewport.scale
        this.previousView = ''
        this.detachHistory = model.history.onSettled(() => {
            if (!this.readOnly) {
                send('changed')
                // undo/redo advance the history index after replaying the transaction.
                queueMicrotask(() => this.toolState())
            }
        })
        return warnings
    }

    private value(): Wrapped {
        if (!this.original || !this.model)
            throw new Error(text('The blueprint is still loading.', '蓝图仍在加载。'))
        if (this.readOnly || !this.baseline) return this.original
        const next = snapshot(this.model)
        if (JSON.stringify(this.baseline) === JSON.stringify(next)) return this.original
        if (this.original.blueprint.version && this.original.blueprint.version < 2 * 2 ** 48) {
            // Legacy directions, circuit wires and module requests are migrated
            // together. Do not mix pre-2.0 entity records with the new version.
            const supported = new Set<string>(Object.keys(this.model.serialize(true)))
            const preserved = Object.entries(this.original.blueprint).filter(
                ([key]) => !supported.has(key)
            )
            return { ...this.original, blueprint: { ...Object.fromEntries(preserved), ...next } }
        }
        const blueprint = applyEdits(
            this.original.blueprint,
            this.baseline,
            next
        ) as Wrapped['blueprint']
        blueprint.version = next.version
        return { ...this.original, blueprint }
    }

    encode(): Promise<string> {
        return packBlueprintJson(this.value())
    }

    async replace(source?: string): Promise<boolean> {
        if (this.readOnly) return false
        const previousId = this.loadId
        const raw = (source ?? (await navigator.clipboard.readText())).trim()
        if (!raw.startsWith('0') && !raw.startsWith('{')) {
            throw new Error(
                text(
                    'Enter a blueprint string or JSON. Open website links from the import page.',
                    '请输入蓝图串或 JSON。网站链接通过本站导入页打开。'
                )
            )
        }
        const value = raw.startsWith('{') ? JSON.parse(raw) : await unpackBlueprintString(raw)
        const task = this.queue.then(async () => {
            if (this.readOnly || this.loadId !== previousId) return false
            const warnings = await this.load(value, true)
            send('loaded', { id: this.loadId, warnings, editable: !this.readOnly, replaced: true })
            send('changed')
            return true
        })
        this.queue = task.then(
            () => {},
            () => {}
        )
        return task
    }

    private toolState(message?: string): void {
        send('tool-state', {
            tool: this.tool,
            hasClipboard: this.editor.workspaceTools.hasClipboard,
            canUndo: this.model?.history.canUndo ?? false,
            canRedo: this.model?.history.canRedo ?? false,
            highEntities: this.highEntities,
            quality: cursorQuality.current,
            altMode: this.editor.infoOverlayVisible,
            message,
        })
    }

    private setTool(tool: AreaTool | 'paste' | null, message?: string): void {
        this.tool = tool
        this.drag = undefined
        this.selectionBox.hidden = true
        this.editor.workspaceTools.clearPreview()
        document.documentElement.classList.toggle('workspace-selecting', !!tool)
        this.input.dataset.tool = tool ?? ''
        this.toolState(message)
    }

    private runShortcut(action: string, event?: KeyboardEvent | WheelEvent): boolean {
        if (!this.model) return false
        if (action === 'zoom-in' || action === 'zoom-out') {
            const direction = action === 'zoom-in' ? 1 : -1
            if (event instanceof WheelEvent) {
                const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1
                this.editor.zoomAt(
                    Math.exp(direction * Math.min(600, Math.abs(event.deltaY) * unit) * 0.0015),
                    event.clientX,
                    event.clientY
                )
            } else this.editor.zoomStep(direction > 0)
            return true
        }
        if (action === 'zoom-1' || action === 'zoom-2') {
            this.editor.zoomAt(
                (action === 'zoom-2' ? 2 : 1) / this.editor.viewportScale,
                innerWidth / 2,
                innerHeight / 2
            )
            return true
        }
        if (action === 'back' || action === 'forward') return false
        if (action.startsWith('ui-')) {
            send('workshop-action', { action })
            return true
        }
        if (action === 'fit') {
            this.editor.fitWorkspace(this.fullScreenHUD)
            this.fitScale = this.editor.workspaceViewport.scale
            return true
        }
        if (action === 'menu') {
            if (!this.readOnly && (this.tool || !['NONE', 'EDIT'].includes(this.editor.mode)))
                this.useTool('cancel')
            else send('workshop-action', { action: 'menu' })
            return true
        }
        if (action === 'library' || action === 'search') {
            send('workshop-action', { action })
            return true
        }
        if (action === 'browse-prev' || action === 'browse-next') {
            if (this.tool === 'paste')
                this.editor.workspaceTools.cycleClipboard(action === 'browse-prev' ? 1 : -1)
            else send('workshop-action', { action })
            return true
        }
        if (this.readOnly) return false
        if (action.startsWith('@')) {
            if (this.tool && action === '@pipette') {
                this.useTool('cancel')
                return true
            }
            const transform = action.slice(1)
            if (
                this.tool === 'paste' &&
                (transform === 'rotate' ||
                    transform === 'reverseRotate' ||
                    transform === 'flipHorizontal' ||
                    transform === 'flipVertical')
            ) {
                if (!this.editor.workspaceTools.transformClipboard(transform))
                    this.toolState(
                        text('This selection cannot be transformed.', '此选区无法按这个方向变换。')
                    )
                return true
            }
            return false
        }
        if (
            action === 'book' ||
            action === 'rotate-bars' ||
            action === 'next-bar' ||
            action === 'prev-bar' ||
            /^(row|slot)-\d+$/.test(action)
        ) {
            send('workshop-action', { action })
            return true
        }
        if (action === 'red-wire' || action === 'green-wire' || action === 'copper-wire')
            this.useTool('place', action)
        else this.useTool(action)
        return true
    }

    private useTool(command: string, item?: unknown): void {
        if (!this.model || this.readOnly) {
            this.toolState(text('This blueprint is read-only.', '这份蓝图以只读方式打开。'))
            return
        }
        // A quality change also applies to an item already attached to the mouse.
        // Keep its orientation, placement preview and any open inventory.
        if (
            command === 'set-quality' ||
            command === 'cycle-quality-up' ||
            command === 'cycle-quality-down'
        ) {
            if (command === 'set-quality') cursorQuality.set(item)
            else cursorQuality.step(command === 'cycle-quality-up' ? 1 : -1)
            return
        }
        const actions = this.editor.workspaceTools
        if (command === 'rail-layer') {
            if (!actions.toggleRailLayer())
                this.toolState(
                    text('Hold a rail to switch its layer.', '拿起铁轨后可切换地面和高架。')
                )
            return
        }
        if (command === 'alt-mode') {
            this.editor.toggleWorkspaceInfo()
            this.toolState()
            return
        }
        if (command === 'oil') {
            this.toolState(this.model.generatePipes())
            return
        }
        if (command === 'alignment') {
            this.editor.openBlueprintInfoEditor()
            return
        }
        if (command === 'snap') {
            this.model.snapToGrid = this.model.snapToGrid ? undefined : { x: 1, y: 1 }
            return
        }
        if (command.startsWith('grid-') || command.startsWith('layout-')) {
            const bp = this.model
            const dir = command.split('-')[1],
                x = dir === 'left' ? -1 : dir === 'right' ? 1 : 0,
                y = dir === 'up' ? -1 : dir === 'down' ? 1 : 0
            if (command.startsWith('grid-')) {
                if (!bp.snapToGrid || !bp.absoluteSnapping) {
                    this.toolState(
                        text(
                            'Enable absolute grid snapping first.',
                            '请先在蓝图属性中启用绝对网格吸附。'
                        )
                    )
                    return
                }
                const pos = bp.positionRelativeToGrid ?? { x: 0, y: 0 }
                bp.positionRelativeToGrid = { x: pos.x + x, y: pos.y + y }
            } else {
                const step = bp.getFirstRailRelatedEntityPos() ? 2 : 1,
                    delta = { x: x * step, y: y * step }
                bp.history.transaction('Move blueprint', () => {
                    const tiles = bp.tiles
                        .valuesArray()
                        .map(t => ({ x: t.x, y: t.y, name: t.name }))
                    bp.removeTiles(tiles)
                    for (const e of bp.entities.valuesArray()) e.moveBy(delta)
                    for (const t of tiles)
                        bp.createTiles(t.name, [{ x: t.x + delta.x, y: t.y + delta.y }])
                })
            }
            return
        }
        actions.clearCursor()
        switch (command) {
            case 'copy':
            case 'cut':
            case 'blueprint':
            case 'apply-quality':
            case 'upgrade':
            case 'deconstruct':
                this.setTool(
                    command,
                    text('Drag over the area to select it.', '在画布上拖动框选范围。')
                )
                break
            case 'paste':
                if (actions.hasClipboard)
                    this.setTool(
                        'paste',
                        text('Click to place. Press Esc to finish.', '单击放置，按 Esc 结束。')
                    )
                else this.setTool(null, text('Copy a selection first.', '请先复制一块区域。'))
                break
            case 'toggle-height':
                this.highEntities = !this.highEntities
                this.editor.setTallVisibility(this.highEntities)
                this.setTool(null)
                break
            case 'undo':
            case 'redo':
                this.editor.undoWorkspace(command === 'redo')
                this.setTool(null)
                break
            case 'inventory':
                this.setTool(null)
                actions.inventory()
                break
            case 'place':
                this.setTool(null)
                if (typeof item === 'string' && item) actions.chooseItem(item)
                break
            case 'cancel':
                this.setTool(null)
                break
            default:
                return
        }
        if (this.tool) this.input.focus({ preventScroll: true })
        else document.querySelector<HTMLCanvasElement>('#editor')?.focus({ preventScroll: true })
    }

    private world(point: Position): Position {
        const v = this.editor.workspaceViewport
        return { x: (point.x - v.x) / v.scale, y: (point.y - v.y) / v.scale }
    }

    private updateMarquee(from: Position, to: Position): void {
        const style = this.selectionBox.style
        style.left = Math.min(from.x, to.x) + 'px'
        style.top = Math.min(from.y, to.y) + 'px'
        style.width = Math.max(2, Math.abs(to.x - from.x)) + 'px'
        style.height = Math.max(2, Math.abs(to.y - from.y)) + 'px'
        this.selectionBox.hidden = false
    }

    private finishTool(
        from: Position,
        to: Position,
        downgrade: boolean,
        placement: 'normal' | 'force' | 'super'
    ): void {
        const tool = this.tool
        if (!tool || this.readOnly) return
        try {
            if (tool === 'paste') {
                const placed = this.editor.workspaceTools.paste(this.world(to), placement)
                this.toolState(
                    placed
                        ? undefined
                        : text(
                              'The selection overlaps another building.',
                              '这里已有建筑，无法粘贴。'
                          )
                )
                return
            }
            const result = this.editor.workspaceTools.select(
                tool,
                this.world(from),
                this.world(to),
                this.value().blueprint,
                downgrade
            )
            if (!result.count) {
                this.toolState(
                    downgrade
                        ? text('No lower-tier buildings here.', '此范围内没有可降级的建筑。')
                        : tool === 'upgrade'
                          ? text('No upgradeable buildings here.', '此范围内没有可升级的建筑。')
                          : tool === 'apply-quality'
                            ? text('No buildings in this selection.', '所选范围内没有建筑。')
                            : text('This area is empty.', '此范围内没有可操作的对象。')
                )
                return
            }
            if (tool === 'blueprint' && result.blueprint)
                send('selection-blueprint', { blueprint: { blueprint: result.blueprint } })
            if (tool === 'cut' || tool === 'copy') {
                this.setTool('paste', text('Click to paste the selection.', '单击画布粘贴选区。'))
                this.editor.workspaceTools.previewPaste(this.world(to))
            } else this.setTool(null)
        } catch (error) {
            this.toolState(error instanceof Error ? error.message : String(error))
        }
    }

    private bindGestures(): void {
        const points = new Map<number, Position>()
        let start: Position | undefined
        let tap = false
        const input = this.input
        input.addEventListener('contextmenu', event => {
            event.preventDefault()
            if (this.tool && this.tool !== 'upgrade') this.setTool(null)
        })
        input.addEventListener(
            'wheel',
            e => {
                e.preventDefault()
                const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1
                const delta = Math.max(-600, Math.min(600, e.deltaY * unit))
                if (this.model) this.editor.zoomAt(Math.exp(-delta * 0.0015), e.clientX, e.clientY)
            },
            { passive: false }
        )
        input.addEventListener('pointerdown', e => {
            const downgrade = this.tool === 'upgrade' && e.button === 2
            const matches = this.preferences.match(e)
            const modified = (id: string) =>
                this.preferences.bindings.has('@' + id)
                    ? matches.includes('@' + id)
                    : e.button === 0 &&
                      e.shiftKey &&
                      !e.altKey &&
                      (id === 'superForcedBuild'
                          ? e.ctrlKey || e.metaKey
                          : !e.ctrlKey && !e.metaKey)
            const placement =
                this.tool !== 'paste'
                    ? 'normal'
                    : modified('superForcedBuild')
                      ? 'super'
                      : modified('ghostBuild')
                        ? 'force'
                        : 'normal'
            if (this.tool && (e.button === 0 || downgrade || placement !== 'normal')) {
                e.preventDefault()
                input.setPointerCapture(e.pointerId)
                this.drag = {
                    point: { x: e.clientX, y: e.clientY },
                    id: e.pointerId,
                    downgrade,
                    placement,
                }
                if (this.tool !== 'paste') this.updateMarquee(this.drag.point, this.drag.point)
                return
            }
            if (e.button !== 0 && e.button !== 1) return
            input.setPointerCapture(e.pointerId)
            const p = { x: e.clientX, y: e.clientY }
            points.set(e.pointerId, p)
            tap = points.size === 1 && e.button === 0
            start = p
        })
        input.addEventListener('pointermove', e => {
            if (this.tool === 'paste')
                this.editor.workspaceTools.previewPaste(this.world({ x: e.clientX, y: e.clientY }))
            if (this.drag?.id === e.pointerId) {
                if (this.tool !== 'paste')
                    this.updateMarquee(this.drag.point, { x: e.clientX, y: e.clientY })
                return
            }
            const previous = points.get(e.pointerId)
            if (!previous || !this.model) return
            const p = { x: e.clientX, y: e.clientY }
            points.set(e.pointerId, p)
            if (start && Math.hypot(p.x - start.x, p.y - start.y) > 4) tap = false
            if (points.size === 1) this.editor.panBy(p.x - previous.x, p.y - previous.y)
            if (points.size === 2) {
                const other = [...points.values()].find(position => position !== p)
                if (!other) return
                const oldDist = Math.hypot(previous.x - other.x, previous.y - other.y)
                const dist = Math.hypot(p.x - other.x, p.y - other.y)
                if (oldDist > 0 && dist > 0) {
                    this.editor.zoomAt(
                        dist / oldDist,
                        (previous.x + other.x) / 2,
                        (previous.y + other.y) / 2
                    )
                    this.editor.panBy((p.x - previous.x) / 2, (p.y - previous.y) / 2)
                }
            }
        })
        input.addEventListener('pointerup', e => {
            if (this.drag?.id === e.pointerId) {
                const { point: from, downgrade, placement } = this.drag
                this.drag = undefined
                this.selectionBox.hidden = true
                this.finishTool(from, { x: e.clientX, y: e.clientY }, downgrade, placement)
                return
            }
            if (tap && points.has(e.pointerId) && this.model) {
                const view = this.editor.workspaceViewport
                send('point', {
                    x: (e.clientX - view.x) / view.scale,
                    y: (e.clientY - view.y) / view.scale,
                })
            }
            tap = false
            points.delete(e.pointerId)
        })
        for (const type of ['pointercancel', 'lostpointercapture'] as const) {
            input.addEventListener(type, e => {
                if (this.drag?.id === e.pointerId) {
                    this.drag = undefined
                    this.selectionBox.hidden = true
                }
                tap = false
                points.delete(e.pointerId)
            })
        }
    }
}
