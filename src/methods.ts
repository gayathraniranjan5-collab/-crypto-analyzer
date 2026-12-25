import { atr, bollinger, ema, findSwings, macd, rsi, sma } from './indicators';
import type { Bands, Macd, Series, Swing } from './indicators';
import type { Candle, Interval } from './types';

export type MethodId =
  | 'classical' | 'wyckoff' | 'volume' | 'elliott' | 'harmonic'
  | 'reversion' | 'quant' | 'derivatives' | 'onchain' | 'sentiment';

export interface Finding {
  key: string;
  points: number;
  /** Filled into the text; `price` is formatted like a price, `v` is shown as is. */
  price?: number;
  v?: string;
}

export interface MethodResult {
  id: MethodId;
  /** -100 (bearish) to +100 (bullish), or null when the method has nothing to say now. */
  score: number | null;
  findings: Finding[];
  /** Prices this method expects to matter, used for stops and targets. */
  levels: number[];
}

/** The slowest input is a 200-period average. */
export const MIN_CANDLES = 200;
const SPAN = 5;
const HORIZON = 10;

export interface Indicators {
  ema20: Series;
  ema50: Series;
  ema200: Series;
  rsi: Series;
  macd: Macd;
  bands: Bands;
  atr: Series;
  volAvg: Series;
}

export function computeIndicators(candles: Candle[]): Indicators {
  const closes = candles.map((c) => c.close);
  return {
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    rsi: rsi(closes),
    macd: macd(closes),
    bands: bollinger(closes),
    atr: atr(candles),
    volAvg: sma(candles.map((c) => c.volume), 20),
  };
}

interface Stats {
  z: number;
  slope: number;
  r2: number;
  /** Chance that price is higher `HORIZON` candles later, from earlier similar candles. */
  probability: number | null;
  /** Share of this model's earlier predictions that were right. */
  hitRate: number | null;
}

export interface Context {
  candles: Candle[];
  ind: Indicators;
  swings: Swing[];
  stats: (Stats | null)[];
  interval: Interval;
}

export function buildContext(candles: Candle[], interval: Interval): Context {
  return {
    candles, interval,
    ind: computeIndicators(candles),
    swings: findSwings(candles, SPAN),
    stats: computeStats(candles),
  };
}

const clamp = (v: number) => Math.round(Math.max(-100, Math.min(100, v)));
const total = (f: Finding[]) => clamp(f.reduce((s, x) => s + x.points, 0));

/** Swings that were already confirmed when candle `i` closed. */
export const swingsAt = (ctx: Context, i: number) => ctx.swings.filter((s) => s.index + SPAN <= i);

/** Reduces swings to a strict high/low zigzag, keeping the more extreme of repeats. */
export function zigzag(swings: Swing[]): Swing[] {
  const out: Swing[] = [];
  for (const s of swings) {
    const last = out.at(-1);
    if (last?.type !== s.type) out.push(s);
    else if (s.type === 'high' ? s.price > last.price : s.price < last.price) out[out.length - 1] = s;
  }
  return out;
}

// ---------- 1. Classical technical analysis ----------

function trendIndicators(ctx: Context, i: number): Finding[] {
  const { ind } = ctx;
  const c = ctx.candles[i];
  const out: Finding[] = [];
  const add = (key: string, points: number, v?: string) => out.push({ key, points, v });

  const e20 = ind.ema20[i]!;
  const e50 = ind.ema50[i]!;
  if (e20 > e50) add('emaUp', 15);
  else if (e20 < e50) add('emaDown', -15);
  const e200 = ind.ema200[i]!;
  if (c.close > e200) add('aboveLong', 10);
  else if (c.close < e200) add('belowLong', -10);
  const hist = ind.macd.hist[i]!;
  if (hist > 0) add('macdUp', 10);
  else if (hist < 0) add('macdDown', -10);
  const r = ind.rsi[i]!;
  if (r >= 55 && r < 70) add('rsiStrong', 5, r.toFixed(0));
  else if (r <= 45 && r > 30) add('rsiWeak', -5, r.toFixed(0));
  return out;
}

const lineAt = (a: Swing, b: Swing, i: number) =>
  a.price + ((b.price - a.price) * (i - a.index)) / (b.index - a.index);

/** High, low and close of the previous day (or week, on the daily chart). */
function previousPeriod(ctx: Context, i: number) {
  const day = 86_400_000;
  // 1970-01-01 was a Thursday; shifting by three days starts weeks on Monday.
  const id = (c: Candle) => (ctx.interval === '1d' ? Math.floor((c.time / day + 3) / 7) : Math.floor(c.time / day));
  const target = id(ctx.candles[i]) - 1;
  let high = -Infinity;
  let low = Infinity;
  let close: number | null = null;
  for (let j = i; j >= 0 && id(ctx.candles[j]) >= target; j--) {
    if (id(ctx.candles[j]) !== target) continue;
    close ??= ctx.candles[j].close;
    high = Math.max(high, ctx.candles[j].high);
    low = Math.min(low, ctx.candles[j].low);
  }
  return close === null ? null : { high, low, close };
}

function classical(ctx: Context, i: number, zz: Swing[]): MethodResult {
  const { candles } = ctx;
  const close = candles[i].close;
  const a = ctx.ind.atr[i]!;
  const findings = trendIndicators(ctx, i);
  const levels: number[] = [];
  const add = (key: string, points: number, price?: number) => findings.push({ key, points, price });

  const highs = zz.filter((s) => s.type === 'high').slice(-2);
  const lows = zz.filter((s) => s.type === 'low').slice(-2);
  if (highs.length === 2 && lows.length === 2) {
    const [h1, h2] = highs;
    const [l1, l2] = lows;
    if (h2.price > h1.price && l2.price > l1.price) add('structureUp', 20);
    else if (h2.price < h1.price && l2.price < l1.price) add('structureDown', -20);

    // Trendline through the last two swings of a trend: a close beyond it is a break.
    if (l2.price > l1.price) {
      const line = lineAt(l1, l2, i);
      if (close < line) add('trendlineBreakDown', -15, line);
      else if (close - line < a) add('trendlineHoldUp', 10, line);
    }
    if (h2.price < h1.price) {
      const line = lineAt(h1, h2, i);
      if (close > line) add('trendlineBreakUp', 15, line);
      else if (line - close < a) add('trendlineHoldDown', -10, line);
    }

    // Triangle: the gap between the two lines shrinks by at least 30%.
    const start = Math.max(h1.index, l1.index);
    const end = Math.max(h2.index, l2.index);
    const wide = lineAt(h1, h2, start) - lineAt(l1, l2, start);
    const narrow = lineAt(h1, h2, end) - lineAt(l1, l2, end);
    const top = lineAt(h1, h2, i);
    const bottom = lineAt(l1, l2, i);
    if (narrow > 0 && narrow < wide * 0.7 && h2.price <= h1.price + a * 0.5 && l2.price >= l1.price - a * 0.5 && top > bottom) {
      if (close > top) add('triangleUp', 20, top);
      else if (close < bottom) add('triangleDown', -20, bottom);
      else add('triangleInside', 0);
    }
  }

  const five = zz.slice(-5);
  if (five.length === 5 && i - five[4].index <= 40) {
    const [s1, n1, head, n2, s2] = five;
    const top = head.type === 'high';
    const dir = top ? 1 : -1;
    const prominent = (head.price - Math.max(dir * s1.price, dir * s2.price) * dir) * dir > a;
    const even = Math.abs(s1.price - s2.price) < 1.5 * a;
    if (prominent && even) {
      const neck = (n1.price + n2.price) / 2;
      const broken = (neck - close) * dir > 0;
      add(top ? 'headShoulders' : 'inverseHeadShoulders', -dir * (broken ? 30 : 10), neck);
      if (broken) levels.push(neck - (head.price - neck));
    }
  }

  // Flag: a fast move, then a short pause that gives back less than half of it.
  const pause = 8;
  const pole = 12;
  const poleMove = candles[i - pause].close - candles[i - pause - pole].close;
  const rest = candles.slice(i - pause + 1, i + 1);
  const restRange = Math.max(...rest.map((c) => c.high)) - Math.min(...rest.map((c) => c.low));
  if (Math.abs(poleMove) > 4 * a && restRange < Math.abs(poleMove) * 0.5) {
    add(poleMove > 0 ? 'flagUp' : 'flagDown', poleMove > 0 ? 15 : -15);
  }

  // Breakout and retest of the most recent swing level crossed in the last 20 candles.
  for (const s of zz.slice(-6).reverse()) {
    const up = s.type === 'high';
    const beyond = (c: Candle) => (up ? c.close > s.price : c.close < s.price);
    if (!beyond(candles[i])) continue;
    let cross = i;
    while (cross > s.index && beyond(candles[cross])) cross--;
    if (i - cross > 20 || cross === s.index) continue;
    const retested = candles.slice(cross + 2, i + 1)
      .some((c) => (up ? c.low <= s.price + 0.3 * a : c.high >= s.price - 0.3 * a));
    if (up) add(retested ? 'retestUp' : 'breakoutUp', retested ? 20 : 10, s.price);
    else add(retested ? 'retestDown' : 'breakoutDown', retested ? -20 : -10, s.price);
    break;
  }

  const prev = previousPeriod(ctx, i);
  if (prev) {
    const p = (prev.high + prev.low + prev.close) / 3;
    if (close !== p) add(close > p ? 'pivotAbove' : 'pivotBelow', close > p ? 5 : -5, p);
    levels.push(p, 2 * p - prev.low, 2 * p - prev.high, p + prev.high - prev.low, p - prev.high + prev.low);
  }
  return { id: 'classical', score: total(findings), findings, levels };
}

// ---------- 2. Wyckoff ----------

function wyckoff(ctx: Context, i: number): MethodResult {
  const { candles, ind } = ctx;
  const none: MethodResult = { id: 'wyckoff', score: null, findings: [{ key: 'wyckoffNone', points: 0 }], levels: [] };
  const recent = 10;
  const start = i - 70;
  const range = candles.slice(start, i - recent + 1);
  const high = Math.max(...range.map((c) => c.high));
  const low = Math.min(...range.map((c) => c.low));
  const net = Math.abs(range.at(-1)!.close - range[0].close);
  // Sideways means the net move is small compared with the height of the range.
  if (net > (high - low) * 0.4 || high - low > 14 * ind.atr[i]!) return none;

  const findings: Finding[] = [];
  const before = candles[start].close - candles[Math.max(0, start - 60)].close;
  if (before < 0) findings.push({ key: 'accumulation', points: 15 });
  else if (before > 0) findings.push({ key: 'distribution', points: -15 });

  const close = candles[i].close;
  const last = candles.slice(i - recent + 1, i + 1);
  const strong = (k: number) => candles[k].volume > 1.3 * ind.volAvg[k]!;
  let brokeUp = false;
  let brokeDown = false;
  for (let k = i - recent + 1; k <= i; k++) {
    if (strong(k) && candles[k].close > high) brokeUp = true;
    if (strong(k) && candles[k].close < low) brokeDown = true;
  }
  if (close > high && brokeUp) findings.push({ key: 'sos', points: 60, price: high });
  else if (close < low && brokeDown) findings.push({ key: 'sow', points: -60, price: low });
  else if (close > low && close < high) {
    const spring = last.some((c) => c.low < low);
    const upthrust = last.some((c) => c.high > high);
    if (spring && !upthrust) findings.push({ key: 'spring', points: 55, price: low });
    if (upthrust && !spring) findings.push({ key: 'upthrust', points: -55, price: high });
  }
  return { id: 'wyckoff', score: total(findings), findings, levels: [high, low] };
}

// ---------- 3. Volume profile ----------

export interface Profile {
  poc: number;
  vah: number;
  val: number;
  highNodes: number[];
  lowNodes: number[];
}

/** Spreads each candle's volume evenly over its range, then finds the 70% value area. */
export function volumeProfile(candles: Candle[], bins = 48): Profile | null {
  const low = Math.min(...candles.map((c) => c.low));
  const high = Math.max(...candles.map((c) => c.high));
  const step = (high - low) / bins;
  if (!(step > 0)) return null;
  const vol = new Array<number>(bins).fill(0);
  const bin = (p: number) => Math.min(bins - 1, Math.floor((p - low) / step));
  for (const c of candles) {
    const from = bin(c.low);
    const to = bin(c.high);
    for (let b = from; b <= to; b++) vol[b] += c.volume / (to - from + 1);
  }
  const sum = vol.reduce((x, y) => x + y, 0);
  if (!(sum > 0)) return null;
  const mid = (b: number) => low + (b + 0.5) * step;
  const poc = vol.indexOf(Math.max(...vol));
  let lo = poc;
  let hi = poc;
  let covered = vol[poc];
  while (covered < sum * 0.7) {
    const below = lo > 0 ? vol[lo - 1] : -1;
    const above = hi < bins - 1 ? vol[hi + 1] : -1;
    if (above >= below) covered += vol[++hi];
    else covered += vol[--lo];
  }
  const highNodes: number[] = [];
  const lowNodes: number[] = [];
  for (let b = 2; b < bins - 2; b++) {
    const near = vol.slice(b - 2, b + 3);
    if (vol[b] === Math.max(...near) && vol[b] > (1.2 * sum) / bins) highNodes.push(mid(b));
    if (vol[b] === Math.min(...near) && vol[b] < (0.6 * sum) / bins) lowNodes.push(mid(b));
  }
  return { poc: mid(poc), vah: mid(hi) + step / 2, val: mid(lo) - step / 2, highNodes, lowNodes };
}

const nearest = (list: number[], price: number) =>
  list.reduce<number | null>((best, p) => (best === null || Math.abs(p - price) < Math.abs(best - price) ? p : best), null);

function volume(ctx: Context, i: number): MethodResult {
  const close = ctx.candles[i].close;
  const p = volumeProfile(ctx.candles.slice(i - MIN_CANDLES + 1, i + 1));
  if (!p) return { id: 'volume', score: null, findings: [], levels: [] };
  const findings: Finding[] = [];
  if (close > p.vah) findings.push({ key: 'aboveValue', points: 45, price: p.vah });
  else if (close < p.val) findings.push({ key: 'belowValue', points: -45, price: p.val });
  else findings.push({ key: close > p.poc ? 'abovePoc' : 'belowPoc', points: close > p.poc ? 20 : -20 });
  findings.push(
    { key: 'poc', points: 0, price: p.poc },
    { key: 'vah', points: 0, price: p.vah },
    { key: 'val', points: 0, price: p.val },
  );
  const hvn = nearest(p.highNodes, close);
  const lvn = nearest(p.lowNodes, close);
  if (hvn !== null) findings.push({ key: 'hvn', points: 0, price: hvn });
  if (lvn !== null) findings.push({ key: 'lvn', points: 0, price: lvn });
  return { id: 'volume', score: total(findings), findings, levels: [p.poc, p.vah, p.val, ...p.highNodes] };
}

// ---------- 4. Elliott wave ----------

/** Checks the three unbreakable impulse rules on 0-1-2-3-4(-5), given as upward prices. */
export function isImpulse(w: number[]): boolean {
  const [w0, w1, w2, w3, w4, w5] = w;
  const one = w1 - w0;
  const three = w3 - w2;
  if (!(one > 0 && w2 > w0 && w2 < w1 && w3 > w1 && w4 > w1 && w4 < w3)) return false;
  if (w5 === undefined) return three > one * 0.6;
  return w5 > w4 && !(three < one && three < w5 - w4);
}

function elliott(ctx: Context, i: number, zz: Swing[]): MethodResult {
  const none: MethodResult = { id: 'elliott', score: null, findings: [{ key: 'elliottNone', points: 0 }], levels: [] };
  const close = ctx.candles[i].close;
  const result = (key: string, points: number, target: number): MethodResult =>
    ({ id: 'elliott', score: points, findings: [{ key, points, price: target }], levels: [target] });

  // Longest count first. `flip` mirrors prices so bearish waves use the same rules.
  for (const count of [9, 6, 5, 3]) {
    const pts = zz.slice(-count);
    if (pts.length < count || i - pts[count - 1].index > 40) continue;
    const flip = pts[0].type === 'low' ? 1 : -1;
    const w = pts.map((s) => s.price * flip);
    const now = close * flip;
    if (count === 9 && isImpulse(w.slice(0, 6))) {
      // A-B-C finished: the larger trend should resume while the wave start holds.
      const [a, b, c] = w.slice(6);
      if (b < w[5] && c < a && c > w[0] && now > c) {
        return result(flip > 0 ? 'abcDoneUp' : 'abcDoneDown', 45 * flip, w[5] * flip);
      }
    }
    if (count === 6 && isImpulse(w) && now < w[5]) {
      const target = w[5] - (w[5] - w[0]) * 0.382;
      if (now > target) return result(flip > 0 ? 'fiveDoneUp' : 'fiveDoneDown', -35 * flip, target * flip);
    }
    if (count === 5 && isImpulse(w) && now > w[4]) {
      const target = w[4] + (w[1] - w[0]);
      if (now < target) return result(flip > 0 ? 'wave5Up' : 'wave5Down', 35 * flip, target * flip);
    }
    if (count === 3) {
      const back = (w[1] - w[2]) / (w[1] - w[0]);
      const target = w[2] + (w[1] - w[0]) * 1.618;
      if (back >= 0.382 && back <= 0.786 && now > w[2] && now < target) {
        const points = now > w[1] ? 60 : 25;
        return result(flip > 0 ? 'wave3Up' : 'wave3Down', points * flip, target * flip);
      }
    }
  }
  return none;
}

// ---------- 5. Harmonic patterns ----------

export type Harmonic = 'Gartley' | 'Bat' | 'Butterfly' | 'Crab' | 'Cypher';

/** Matches X-A-B-C-D prices against the textbook Fibonacci ratios, within 6 points. */
export function harmonicPattern([x, a, b, c, d]: number[]): Harmonic | null {
  const xa = Math.abs(a - x);
  const ab = Math.abs(b - a) / xa;
  const bc = Math.abs(c - b) / Math.abs(b - a);
  const ad = Math.abs(d - a) / xa;
  const xc = Math.abs(c - x) / xa;
  const cd = Math.abs(d - c) / Math.abs(c - x);
  const tol = 0.06;
  const near = (v: number, t: number) => Math.abs(v - t) <= tol;
  const within = (v: number, lo: number, hi: number) => v >= lo - tol && v <= hi + tol;
  if (within(bc, 0.382, 0.886)) {
    if (near(ab, 0.618) && near(ad, 0.786)) return 'Gartley';
    if (within(ab, 0.382, 0.5) && near(ad, 0.886)) return 'Bat';
    if (near(ab, 0.786) && within(ad, 1.27, 1.618)) return 'Butterfly';
    if (within(ab, 0.382, 0.618) && near(ad, 1.618)) return 'Crab';
  }
  if (within(ab, 0.382, 0.618) && within(xc, 1.272, 1.414) && near(cd, 0.786)) return 'Cypher';
  return null;
}

function harmonic(ctx: Context, i: number, zz: Swing[]): MethodResult {
  const none: MethodResult = { id: 'harmonic', score: null, findings: [{ key: 'harmonicNone', points: 0 }], levels: [] };
  const five = zz.slice(-5);
  if (five.length < 5 || i - five[4].index > 15) return none;
  const name = harmonicPattern(five.map((s) => s.price));
  const [, a, , , d] = five;
  const bull = d.type === 'low';
  const close = ctx.candles[i].close;
  // Once price passes D the reversal idea has failed.
  if (!name || (bull ? close < d.price : close > d.price)) return none;
  const points = bull ? 60 : -60;
  const back = (r: number) => d.price + (a.price - d.price) * r;
  return {
    id: 'harmonic', score: points,
    findings: [{ key: bull ? 'harmonicUp' : 'harmonicDown', points, v: name, price: d.price }],
    levels: [back(0.382), back(0.618)],
  };
}

// ---------- 6. Mean reversion ----------

function reversion(ctx: Context, i: number): MethodResult {
  const { candles, ind } = ctx;
  const findings: Finding[] = [];
  const close = candles[i].close;
  const z = ctx.stats[i]!.z;
  const zText = z.toFixed(1);
  if (Math.abs(z) >= 2) findings.push({ key: z > 0 ? 'zHigh' : 'zLow', points: z > 0 ? -40 : 40, v: zText });
  else if (Math.abs(z) >= 1.5) findings.push({ key: z > 0 ? 'zHigh' : 'zLow', points: z > 0 ? -20 : 20, v: zText });
  else findings.push({ key: 'zNormal', points: 0, v: zText });

  const recent = candles.slice(i - 99, i + 1);
  let pv = 0;
  let v = 0;
  for (const c of recent) {
    pv += ((c.high + c.low + c.close) / 3) * c.volume;
    v += c.volume;
  }
  const levels = [ind.bands.middle[i]!];
  if (v > 0) {
    const vwap = pv / v;
    const sd = Math.sqrt(recent.reduce((s, c) => s + c.volume * ((c.high + c.low + c.close) / 3 - vwap) ** 2, 0) / v);
    const dev = sd > 0 ? (close - vwap) / sd : 0;
    const far = Math.abs(dev) >= 2;
    findings.push({ key: far ? (dev > 0 ? 'vwapHigh' : 'vwapLow') : 'vwapNormal', points: far ? (dev > 0 ? -20 : 20) : 0, price: vwap, v: dev.toFixed(1) });
    levels.push(vwap);
  }

  if (close > ind.bands.upper[i]!) findings.push({ key: 'bbHigh', points: -20 });
  else if (close < ind.bands.lower[i]!) findings.push({ key: 'bbLow', points: 20 });

  // Fading a strong trend is how mean reversion loses, so halve the signal there.
  const { r2 } = ctx.stats[i]!;
  let score = total(findings);
  if (score !== 0 && r2 > 0.7) {
    findings.push({ key: 'trendHalved', points: 0 });
    score = Math.round(score / 2);
  }
  // Price near its average is "no trade" for this method, not a vote for neutral.
  return { id: 'reversion', score: score === 0 ? null : score, findings, levels };
}

// ---------- 7. Quantitative ----------

function computeStats(candles: Candle[]): (Stats | null)[] {
  const n = 50;
  const counts = new Map<string, { up: number; all: number }>();
  const states: (string | null)[] = [];
  const out: (Stats | null)[] = [];
  let hits = 0;
  let tested = 0;
  for (let i = 0; i < candles.length; i++) {
    if (i < n - 1) {
      out.push(null);
      states.push(null);
      continue;
    }
    let mean = 0;
    for (let j = 0; j < n; j++) mean += candles[i - n + 1 + j].close / n;
    let xy = 0;
    let yy = 0;
    const xm = (n - 1) / 2;
    for (let j = 0; j < n; j++) {
      const y = candles[i - n + 1 + j].close - mean;
      xy += (j - xm) * y;
      yy += y * y;
    }
    const xx = (n * (n * n - 1)) / 12;
    const sd = Math.sqrt(yy / n);
    const z = sd > 0 ? (candles[i].close - mean) / sd : 0;
    const slope = xy / xx;
    const r2 = yy > 0 ? (xy * xy) / (xx * yy) : 0;
    const state = `${Math.max(-2, Math.min(2, Math.round(z)))}/${Math.sign(slope)}`;
    states.push(state);

    // Learn only from candles whose outcome is already known at candle i.
    const j = i - HORIZON;
    const past = j >= 0 ? states[j] : null;
    if (past && candles[i].close !== candles[j].close) {
      const rose = candles[i].close > candles[j].close;
      const guess = out[j]!.probability;
      if (guess !== null && Math.abs(guess - 0.5) >= 0.03) {
        tested++;
        if (guess > 0.5 === rose) hits++;
      }
      const c = counts.get(past) ?? { up: 0, all: 0 };
      c.all++;
      if (rose) c.up++;
      counts.set(past, c);
    }
    const c = counts.get(state);
    out.push({
      z, slope, r2,
      probability: c && c.all >= 20 ? (c.up + 5) / (c.all + 10) : null,
      hitRate: tested >= 50 ? hits / tested : null,
    });
  }
  return out;
}

function quant(ctx: Context, i: number): MethodResult {
  const { slope, r2, probability, hitRate } = ctx.stats[i]!;
  const findings: Finding[] = [];
  const reg = Math.round(Math.sign(slope) * r2 * 40);
  findings.push({ key: slope >= 0 ? 'regressionUp' : 'regressionDown', points: reg, v: r2.toFixed(2) });
  if (probability !== null) {
    const useful = hitRate !== null && hitRate > 0.5;
    findings.push({
      key: 'probability', v: (probability * 100).toFixed(0),
      points: useful ? Math.round((probability - 0.5) * 200) : 0,
    });
  }
  if (hitRate !== null) findings.push({ key: hitRate > 0.5 ? 'walkGood' : 'walkBad', points: 0, v: (hitRate * 100).toFixed(0) });
  return { id: 'quant', score: total(findings), findings, levels: [] };
}

/** Methods 1-7: everything that can be worked out from candles up to `i`. */
export function priceMethods(ctx: Context, i: number): MethodResult[] {
  const zz = zigzag(swingsAt(ctx, i));
  return [
    classical(ctx, i, zz), wyckoff(ctx, i), volume(ctx, i), elliott(ctx, i, zz),
    harmonic(ctx, i, zz), reversion(ctx, i), quant(ctx, i),
  ];
}
