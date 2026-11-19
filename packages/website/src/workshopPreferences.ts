import actions, { Editor, FD, GridPattern, localisedName } from '@fbe/editor'

function record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

export class WorkshopPreferences {
    public bindings = new Map<string, string>()
    private altTap = ''
    private moduleChoices?: Record<string, string[][]>
    public configure(editor: Editor, raw: unknown, keymap: unknown, editable: boolean): void {
        const value = record(raw)
        if (typeof value.moveSpeed === 'number' && value.moveSpeed >= 5 && value.moveSpeed <= 20)
            editor.moveSpeed = value.moveSpeed
        if (value.pattern === 'checker' || value.pattern === 'grid')
            editor.gridPattern = value.pattern as GridPattern
        if (typeof value.darkTheme === 'boolean')
            editor.gridColor = value.darkTheme ? 0x303030 : 0xc9c9c9
        if (typeof value.limitWireReach === 'boolean') editor.limitWireReach = value.limitWireReach
        if (
            typeof value.pictureResolution === 'number' &&
            [1, 2, 4].includes(value.pictureResolution)
        )
            editor.pictureResolution = value.pictureResolution
        if (typeof value.debug === 'boolean') editor.debug = value.debug
        if (!editable) return
        const oil = { ...editor.oilOutpostSettings }
        for (const id of ['DEBUG', 'BEACONS'])
            if (typeof value[id] === 'boolean') oil[id] = value[id]
        for (const [id, max] of [
            ['MIN_GAP_BETWEEN_UNDERGROUNDS', 9],
            ['MIN_AFFECTED_ENTITIES', 12],
        ] as const) {
            const n = value[id]
            if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= max) oil[id] = n
        }
        for (const [id, entity] of [
            ['PUMPJACK_MODULE', 'pumpjack'],
            ['BEACON_MODULE', 'beacon'],
        ] as const) {
            const name = value[id]
            if (
                typeof name === 'string' &&
                (name === 'none' || this.modules()[entity].some(([id]) => id === name))
            )
                oil[id] = name
        }
        editor.oilOutpostSettings = oil
        this.bindings.clear()
        for (const [id, combo] of Object.entries(record(keymap)))
            if (typeof combo === 'string') this.bindings.set(id, combo)
        if (!this.bindings.size) return
        // Unmatched codes keep hidden upstream bars from handling a remapped or cleared shortcut.
        const native: Record<string, string> = {}
        actions.forEachAction(action => {
            const binding = this.bindings.get('@' + action.name)
            if (binding !== undefined) native[action.name] = binding || 'Unassigned'
            else if (
                /^(quickbar\d+|changeActiveQuickbar|showInfoRight|showInfo|moveEntity(Up|Down|Left|Right))$/.test(
                    action.name
                )
            )
                native[action.name] = 'Unassigned'
        })
        actions.importKeybinds(native)
    }
    public modules(): Record<string, string[][]> {
        return (this.moduleChoices ??= Object.fromEntries(
            ['beacon', 'pumpjack'].map(entity => [
                entity,
                FD.getModulesFor(entity).map(item => [item.name, localisedName(item)]),
            ])
        ))
    }
    public match(e: KeyboardEvent | WheelEvent | PointerEvent): string[] {
        const key =
            e instanceof KeyboardEvent
                ? e.code
                : e instanceof WheelEvent
                  ? e.deltaY < 0
                      ? 'WheelUp'
                      : 'WheelDown'
                  : ['ClickL', 'ClickM', 'ClickR', 'Click4', 'Click5'][e.button]
        if (!key) return []
        const combo = [
            (e.ctrlKey || e.metaKey) && !key.startsWith('Control') && 'Control',
            e.shiftKey && !key.startsWith('Shift') && 'Shift',
            e.altKey && !key.startsWith('Alt') && 'Alt',
            key,
        ]
            .filter(Boolean)
            .join('+')
        return [...this.bindings].filter(([, v]) => v === combo).map(([id]) => id)
    }
    public pressModifier(e: KeyboardEvent): void {
        this.altTap =
            !e.repeat &&
            this.match(e).includes('alt-mode') &&
            /^(Alt|Shift|Control)(Left|Right)$/.test(e.code)
                ? e.code
                : ''
    }
    public interruptTap(): void {
        this.altTap = ''
    }
    public releaseModifier(e: KeyboardEvent): boolean {
        const hit = this.altTap === e.code
        this.altTap = ''
        return hit
    }
}
