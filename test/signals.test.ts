import { describe, expect, it } from 'vitest';
import { atr, bollinger, ema, findSwings, macd, rsi, sma, supportResistance } from '../src/indicators';
import { scoreDerivatives, scoreOnChain, scoreSentiment } from '../src/external';
import { methodText } from '../src/i18n-methods';
import { buildContext, harmonicPattern, isImpulse, priceMethods, volumeProfile } from '../src/methods';
import { closedContext, combine, evaluate, planFor, replay, verdictFor } from '../src/signals';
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
    const { support, resistance } = supportResistance(findSwings(fromCloses(closes)), 100, 1);
    expect(support[0]).toBeCloseTo(89.5, 0);
    expect(resistance[0]).toBeCloseTo(110.5, 0);
  });
});

const ctx = (c: Candle[]) => closedContext(c, '1h');

describe('methods', () => {
  it('never uses later candles, in any price method', () => {
    const all = wave(420, 0.2);
    const full = buildContext(all, '1h');
    for (let i = 199; i < 420; i += 7) {
      expect(priceMethods(buildContext(all.slice(0, i + 1), '1h'), i)).toEqual(priceMethods(full, i));
    }
  });

  it('has text for every finding it can produce', () => {
    const seen = new Set<string>();
    for (const drift of [0.4, 0, -0.4]) {
      const c = buildContext(wave(600, drift), '1h');
      for (let i = 199; i < 600; i++) {
        for (const m of priceMethods(c, i)) {
          expect(m.score === null || (m.score >= -100 && m.score <= 100)).toBe(true);
          [m.id, ...m.findings.map((f) => f.key)].forEach((k) => seen.add(k));
        }
      }
    }
    expect([...seen].filter((k) => !methodText[k])).toEqual([]);
  });

  it('finds the value area around the most traded price', () => {
    const c = [...Array.from({ length: 50 }, (_, i) => candle(i, 100, 100, 1, 1000)), candle(50, 80, 120, 0, 10)];
    const p = volumeProfile(c)!;
    expect(p.poc).toBeGreaterThan(98);
    expect(p.poc).toBeLessThan(102);
    expect(p.val).toBeLessThan(p.poc);
    expect(p.vah).toBeGreaterThan(p.poc);
  });

  it('applies the Elliott impulse rules', () => {
    expect(isImpulse([100, 110, 105, 125, 115, 130])).toBe(true);
    expect(isImpulse([100, 110, 99, 125, 115, 130])).toBe(false); // wave 2 below the start
    expect(isImpulse([100, 110, 105, 125, 108, 130])).toBe(false); // wave 4 overlaps wave 1
    expect(isImpulse([100, 120, 110, 125, 121, 140])).toBe(false); // wave 3 is shortest
  });

  it('recognises harmonic ratios in both directions', () => {
    const bull = [0, 100, 38.2, 70, 21.4];
    expect(harmonicPattern(bull)).toBe('Gartley');
    expect(harmonicPattern(bull.map((p) => 200 - p))).toBe('Gartley');
    expect(harmonicPattern([0, 100, 55, 80, 11.4])).toBe('Bat');
    expect(harmonicPattern([0, 100, 21.4, 60, -27])).toBe('Butterfly');
    expect(harmonicPattern([0, 100, 50, 80, -61.8])).toBe('Crab');
    expect(harmonicPattern([0, 100, 50, 135, 28.9])).toBe('Cypher');
    expect(harmonicPattern([0, 100, 90, 95, 50])).toBeNull();
  });

  it('reads derivatives, on-chain and sentiment data', () => {
    const base = { funding: 0.0001, mark: 100, index: 100, oiChange: 0, priceChange: 0, longShort: 1.5 };
    expect(scoreDerivatives(base).score).toBe(0);
    expect(scoreDerivatives({ ...base, oiChange: 5, priceChange: -3 }).score).toBe(-30);
    expect(scoreDerivatives({ ...base, funding: 0.001, longShort: 3 }).score).toBe(-50);
    const days = Array.from({ length: 28 }, (_, i) => ({
      time: `2026-01-${String(i + 1).padStart(2, '0')}`, AdrActCnt: i < 21 ? '100' : '120', CapMVRVCur: '0.9',
      FlowInExNtv: '80', FlowOutExNtv: '100',
    }));
    expect(scoreOnChain(days.reverse()).score).toBe(75);
    expect(scoreOnChain([]).score).toBeNull();
    expect(scoreSentiment(15, 30).score).toBe(40);
    expect(scoreSentiment(80, 30).score).toBe(-40);
  });
});

describe('signals', () => {
  it('leaves silent methods out of the average', () => {
    const m = (id: 'classical' | 'harmonic', score: number | null) => ({ id, score, findings: [], levels: [] });
    expect(combine([m('classical', 60), m('harmonic', null)], '1h')).toBe(60);
    expect(combine([m('classical', 60), m('harmonic', -60)], '1h')).toBe(30);
    expect(combine([], '1h')).toBe(0);
  });

  it('uses nearby levels for the stop and targets', () => {
    expect(planFor(40, 100, 2, [97, 104, 109, 200])).toEqual({ side: 'long', entry: 100, stop: 96.5, tp1: 104, tp2: 109 });
    expect(planFor(-40, 100, 2, [])).toEqual({ side: 'short', entry: 100, stop: 103, tp1: 97, tp2: 94 });
    expect(planFor(10, 100, 2, [97])).toBeNull();
    expect(planFor(-40, 1, 2, [])).toBeNull();
  });

  it('ignores the candle that is still forming', () => {
    const closed = wave(300, 0.2);
    const forming = { ...candle(300, 260, 900), closed: false };
    expect(evaluate(ctx([...closed, forming]))).toEqual(evaluate(ctx(closed)));
  });

  it('refuses coins without enough history', () => {
    expect(evaluate(ctx(wave(199, 0.2)))).toBeNull();
    expect(evaluate(ctx(wave(200, 0.2)))).not.toBeNull();
  });

  it('gives no plan when the price does not move', () => {
    const flat = evaluate(ctx(Array.from({ length: 250 }, (_, i) => candle(i, 1, 1, 0))))!;
    expect(flat).toMatchObject({ verdict: 'neutral', plan: null });
  });

  it('maps scores to verdicts symmetrically', () => {
    expect([-50, -25, -24, 24, 25, 50].map(verdictFor)).toEqual([
      'strongSell', 'sell', 'neutral', 'neutral', 'buy', 'strongBuy',
    ]);
  });

  it('counts a loss when one candle touches both the stop and the target', () => {
    const base = wave(500, 0.4);
    let n = 200;
    while (n < 500 && !evaluate(ctx(base.slice(0, n)))!.plan) n++;
    const cut = base.slice(0, n);
    const p = cut[n - 1].close;
    const all = [...cut, { ...candle(n, p, p), high: p * 3, low: p / 3 }];
    const result = replay(ctx(all));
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
