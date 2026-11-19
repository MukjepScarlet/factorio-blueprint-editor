import EventEmitter from 'eventemitter3'

/** The ordered, selectable tiers from the base and quality prototypes in Factorio 2.1.24. */
export const qualityTiers = ['normal', 'uncommon', 'rare', 'epic', 'legendary'] as const
export type Quality = (typeof qualityTiers)[number]

class CursorQuality extends EventEmitter<{ change: [Quality] }> {
    public current: Quality = 'normal'

    public set(value: unknown): void {
        const tier = qualityTiers.find(q => q === value)
        if (!tier || tier === this.current) return
        this.current = tier
        this.emit('change', tier)
    }

    public step(delta: number): void {
        this.set(
            qualityTiers[
                Math.max(
                    0,
                    Math.min(qualityTiers.length - 1, qualityTiers.indexOf(this.current) + delta)
                )
            ]
        )
    }

    /** Factorio omits the property for normal quality. Tiles and wires never carry it. */
    public get blueprintValue(): string | undefined {
        return this.current === 'normal' ? undefined : this.current
    }
}

export const cursorQuality = new CursorQuality()
