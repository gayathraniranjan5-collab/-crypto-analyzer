import { describe, expect, it } from 'vitest';
import { atr, bollinger, ema, macd, rsi, sma, supportResistance } from '../src/indicators';
import { analyze, computeIndicators, replay, scoreAt, verdictFor } from '../src/signals';
import { formatPrice, formatSigned } from '../src/format';
import type { Candle } from '../src/types';

function candle(i: number, open: number, close: number, spread = 0.5, volume = 100): Candle {
  return {
    time: i * 3_600_000, open, close, volume, closed: true,
    high: Math.max(open, close) + spread, low: Math.min(open, close) - spread,
  };
}

/** Builds candles from closing prices. */
const fromCloses = (closes: number[]) => closes.map((c, i) => candle(i, closes[i - 1] ?? c, c));

const wave = (n: number, drift: number) =>
  fromCloses(Array.from({ length: n }, (_, i) => 200 + i * drift + 6 * Math.sin(i / 7) + 2 * Math.sin(i * 1.7)));

describe('indicators', () => {
  it('computes simple and exponential averages', () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
    expect(ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(ema([1, 2], 3)).toEqual([null, null]);
  });

  it("matches Wilder's published RSI example", () => {
    const closes = [
      44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.0,
    ];
    const out = rsi(closes, 14);
    expect(out[13]).toBeNull();
    expect(out[14]).toBeCloseTo(70.46, 1);
    expect(out[15]).toBeCloseTo(66.25, 1);
  });

  it('handles RSI extremes without dividing by zero', () => {
    expect(rsi(Array(20).fill(5)).at(-1)).toBe(50);
    expect(rsi(Array.from({ length: 20 }, (_, i) => i)).at(-1)).toBe(100);
    expect(rsi(Array.from({ length: 20 }, (_, i) => 50 - i)).at(-1)).toBe(0);
  });

  it('keeps every MACD series aligned with its input', () => {
    for (const n of [5, 30, 60]) {
      const m = macd(Array.from({ length: n }, (_, i) => i * i));
      expect([m.macd.length, m.signal.length, m.hist.length]).toEqual([n, n, n]);
    }
    const m = macd(Array.from({ length: 60 }, (_, i) => i * i));
    expect(m.macd[24]).toBeNull();
    expect(m.macd[25]).not.toBeNull();
    expect(m.signal[32]).toBeNull();
    expect(m.signal[33]).not.toBeNull();
  });

  it('computes Bollinger bands from the population deviation', () => {
    const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8);
    expect(b.upper[7]).toBeCloseTo(9);
    expect(b.lower[7]).toBeCloseTo(1);
  });

  it('counts gaps in the true range', () => {
    const c = [candle(0, 10, 10, 1), candle(1, 20, 20, 1), candle(2, 20, 20, 1)];
    expect(atr(c, 2)[2]).toBeCloseTo((11 + 2) / 2);
  });

  it('finds repeated swing levels and sorts them by distance', () => {
    const closes = Array.from({ length: 120 }, (_, i) => 100 + 10 * Math.sin((i * 2 * Math.PI) / 24));
    const { support, resistance } = supportResistance(fromCloses(closes), 100, 1);
    expect(support[0]).toBeCloseTo(89.5, 0);
    expect(resistance[0]).toBeCloseTo(110.5, 0);
  });
});

describe('signals', () => {
  it('follows the trend in both directions', () => {
    const up = analyze(wave(400, 0.4))!;
    const down = analyze(wave(400, -0.4))!;
    expect(up.reasons.map((r) => r.key)).toContain('aboveLong');
    expect(down.reasons.map((r) => r.key)).toContain('belowLong');
    expect(up.score).toBeGreaterThan(down.score);
  });

  it('puts the stop and targets on the correct sides', () => {
    let longs = 0;
    let shorts = 0;
    for (let n = 200; n < 400; n++) {
      for (const drift of [0.4, -0.4]) {
        const plan = analyze(wave(n, drift))!.plan;
        if (plan?.side === 'long') {
          longs++;
          expect(plan.stop < plan.entry && plan.entry < plan.tp1 && plan.tp1 < plan.tp2).toBe(true);
        } else if (plan) {
          shorts++;
          expect(plan.stop > plan.entry && plan.entry > plan.tp1 && plan.tp1 > plan.tp2).toBe(true);
        }
      }
    }
    expect(longs).toBeGreaterThan(0);
    expect(shorts).toBeGreaterThan(0);
  });

  it('never uses later candles', () => {
    const all = wave(400, 0.2);
    const full = scoreAt(all, computeIndicators(all), 300);
    const cut = all.slice(0, 301);
    expect(scoreAt(cut, computeIndicators(cut), 300)).toEqual(full);
  });

  it('ignores the candle that is still forming', () => {
    const closed = wave(300, 0.2);
    const forming = { ...candle(300, 260, 900), closed: false };
    expect(analyze([...closed, forming])).toEqual(analyze(closed));
  });

  it('refuses coins without enough history', () => {
    expect(analyze(wave(199, 0.2))).toBeNull();
    expect(analyze(wave(200, 0.2))).not.toBeNull();
  });

  it('stays neutral when the price does not move', () => {
    const flat = analyze(Array.from({ length: 250 }, (_, i) => candle(i, 1, 1, 0)))!;
    expect(flat).toMatchObject({ score: 0, verdict: 'neutral', plan: null });
  });

  it('maps scores to verdicts symmetrically', () => {
    expect([-60, -30, -29, 29, 30, 60].map(verdictFor)).toEqual([
      'strongSell', 'sell', 'neutral', 'neutral', 'buy', 'strongBuy',
    ]);
  });

  it('counts a loss when one candle touches both the stop and the target', () => {
    const base = wave(400, 0.4);
    const ind = computeIndicators(base);
    let i = 199;
    while (verdictFor(scoreAt(base, ind, i).score) === 'neutral') i++;
    const cut = base.slice(0, i + 1);
    const p = cut[i].close;
    const huge: Candle = { ...candle(i + 1, p, p), high: p * 3, low: p / 3 };
    const all = [...cut, huge];
    const result = replay(all, computeIndicators(all));
    expect(result).toMatchObject({ trades: 1, wins: 0 });
    expect(result.avgR).toBeLessThan(-1);
  });
});

describe('format', () => {
  it('keeps small prices readable', () => {
    expect(formatPrice(97123.456)).toBe('97,123.46');
    expect(formatPrice(2.34567)).toBe('2.3457');
    expect(formatPrice(0.0000123456)).toBe('0.000012346');
  });

  it('signs changes and never prints a signed zero', () => {
    expect(formatSigned(1.234, 2, '%')).toBe('+1.23%');
    expect(formatSigned(-5, 0)).toBe('−5');
    expect(formatSigned(-0.001, 2, '%')).toBe('0.00%');
  });
});
