import type { Candle } from './types';

/** One value per input element; null until the indicator has enough history. */
export type Series = (number | null)[];

export function sma(values: number[], period: number): Series {
  let sum = 0;
  return values.map((v, i) => {
    sum += v;
    if (i >= period) sum -= values[i - period];
    return i >= period - 1 ? sum / period : null;
  });
}

/** Exponential average seeded with the simple average of the first `period` values. */
export function ema(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** RSI with Wilder's smoothing. */
export function rsi(closes: number[], period = 14): Series {
  const out: Series = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  const value = () => {
    if (loss === 0) return gain === 0 ? 50 : 100;
    return 100 - 100 / (1 + gain / loss);
  };
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const up = Math.max(d, 0);
    const down = Math.max(-d, 0);
    if (i <= period) {
      gain += up / period;
      loss += down / period;
    } else {
      gain = (gain * (period - 1) + up) / period;
      loss = (loss * (period - 1) + down) / period;
    }
    if (i >= period) out[i] = value();
  }
  return out;
}

export interface Macd {
  macd: Series;
  signal: Series;
  hist: Series;
}

export function macd(closes: number[], fast = 12, slow = 26, smooth = 9): Macd {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line: Series = closes.map((_, i) => (f[i] !== null && s[i] !== null ? f[i]! - s[i]! : null));
  const start = slow - 1;
  const defined = line.slice(start) as number[];
  const signal: Series = [...new Array(Math.min(start, closes.length)).fill(null), ...ema(defined, smooth)];
  const hist: Series = line.map((v, i) => (v !== null && signal[i] !== null ? v - signal[i]! : null));
  return { macd: line, signal, hist };
}

export interface Bands {
  upper: Series;
  middle: Series;
  lower: Series;
}

export function bollinger(closes: number[], period = 20, mult = 2): Bands {
  const middle = sma(closes, period);
  const upper: Series = [];
  const lower: Series = [];
  middle.forEach((m, i) => {
    if (m === null) {
      upper.push(null);
      lower.push(null);
      return;
    }
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (closes[j] - m) ** 2;
    const sd = Math.sqrt(sq / period);
    upper.push(m + mult * sd);
    lower.push(m - mult * sd);
  });
  return { upper, middle, lower };
}

/** Average true range with Wilder's smoothing. */
export function atr(candles: Candle[], period = 14): Series {
  const out: Series = new Array(candles.length).fill(null);
  let value = 0;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prev = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
    value = i <= period ? value + tr / period : (value * (period - 1) + tr) / period;
    if (i >= period) out[i] = value;
  }
  return out;
}

export interface Levels {
  support: number[];
  resistance: number[];
}

export interface Swing {
  index: number;
  price: number;
  type: 'high' | 'low';
}

/** Highs and lows not exceeded by `span` candles on either side. Known only at `index + span`. */
export function findSwings(candles: Candle[], span = 5): Swing[] {
  const out: Swing[] = [];
  for (let i = span; i < candles.length - span; i++) {
    let high = true;
    let low = true;
    for (let j = i - span; j <= i + span; j++) {
      if (candles[j].high > candles[i].high) high = false;
      if (candles[j].low < candles[i].low) low = false;
    }
    if (high) out.push({ index: i, price: candles[i].high, type: 'high' });
    if (low) out.push({ index: i, price: candles[i].low, type: 'low' });
  }
  return out;
}

/**
 * Merges swing prices that lie within `tolerance` of each other. Returns up to
 * `count` nearest levels on each side of `price`, nearest first.
 */
export function supportResistance(swings: Swing[], price: number, tolerance: number, count = 2): Levels {
  const clusters: number[][] = [];
  for (const p of swings.map((s) => s.price).sort((a, b) => a - b)) {
    const group = clusters.at(-1);
    if (group && p - group[0] <= tolerance) group.push(p);
    else clusters.push([p]);
  }
  // A level that price reacted to only once is noise, so require two touches.
  const levels = clusters
    .filter((g) => g.length >= 2)
    .map((g) => g.reduce((a, b) => a + b, 0) / g.length);
  return {
    support: levels.filter((l) => l < price).reverse().slice(0, count),
    resistance: levels.filter((l) => l > price).slice(0, count),
  };
}
