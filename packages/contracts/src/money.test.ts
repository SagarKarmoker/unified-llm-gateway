import { describe, expect, it } from 'vitest';
import { applyMargin, microToUsd, usdToMicro } from './money';

describe('usdToMicro', () => {
  it('parses whole and fractional usd', () => {
    expect(usdToMicro('1')).toBe(1_000_000n);
    expect(usdToMicro('0.000001')).toBe(1n);
    expect(usdToMicro('12.5')).toBe(12_500_000n);
  });

  it('rejects more than six decimals', () => {
    expect(() => usdToMicro('0.0000001')).toThrow(/6 decimal/);
  });

  it('rejects non-numeric input', () => {
    expect(() => usdToMicro('1e3')).toThrow(/Invalid USD/);
    expect(() => usdToMicro('')).toThrow(/Invalid USD/);
  });

  it('round-trips', () => {
    expect(microToUsd(usdToMicro('42.123456'))).toBe('42.123456');
  });
});

describe('applyMargin', () => {
  it('adds the basis-point markup', () => {
    expect(applyMargin(1_000_000n, 1000)).toBe(1_100_000n);
    expect(applyMargin(1_000_000n, 0)).toBe(1_000_000n);
  });

  it('rounds half up at the micro boundary', () => {
    expect(applyMargin(5n, 1000)).toBe(6n); // 5.5 -> 6
    expect(applyMargin(4n, 1000)).toBe(4n); // 4.4 -> 4
  });

  it('rejects invalid margin or negative cost', () => {
    expect(() => applyMargin(1n, -1)).toThrow();
    expect(() => applyMargin(1n, 1.5)).toThrow();
    expect(() => applyMargin(-1n, 100)).toThrow();
  });
});
