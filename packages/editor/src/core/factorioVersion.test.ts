import { expect, it } from 'vite-plus/test'
import { getFactorioVersion } from './factorioVersion'

it('encodes the target and legacy version boundaries as four 16-bit components', () => {
    expect(getFactorioVersion()).toBe(Number(0x0002_0001_0018_0000n))
    expect(getFactorioVersion(2, 1, 0)).toBe(Number(0x0002_0001_0000_0000n))
    expect(getFactorioVersion(0, 17, 10)).toBe(Number(0x0000_0011_000a_0000n))
})
