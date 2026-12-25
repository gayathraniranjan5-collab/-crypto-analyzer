import { atr, bollinger, ema, macd, rsi, sma, supportResistance } from './indicators';
import type { Bands, Levels, Macd, Series } from './indicators';
import type { Candle } from './types';

/** EMA200 is the slowest input, so nothing is scored before this many closed candles. */
export const MIN_CANDLES = 200;

export type Verdict = 'strongBuy' | 'buy' | 'neutral' | 'sell' | 'strongSell';

export interface Reason {
  key:
    | 'emaUp' | 'emaDown'
    | 'aboveLong' | 'belowLong'
    | 'macdUp' | 'macdDown'
    | 'rsiOversold' | 'rsiOverbought' | 'rsiStrong' | 'rsiWeak'
    | 'bbLow' | 'bbHigh'
    | 'volUp' | 'volDown';
  points: number;
  value?: number;
}

export interface Plan {
  side: 'long' | 'short';
  entry: number;
  stop: number;
  tp1: number;
  tp2: number;
}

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

export interface Analysis {
  score: number;
  verdict: Verdict;
  reasons: Reason[];
  plan: Plan | null;
  levels: Levels;
  history: History;
}

export interface History {
  trades: number;
  wins: number;
  /** Mean result in units of risk (R), after fees. */
  avgR: number;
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

/** Scores candle `i` from -100 (bearish) to +100 (bullish), using only data up to `i`. */
export function scoreAt(candles: Candle[], ind: Indicators, i: number): { score: number; reasons: Reason[] } {
  const reasons: Reason[] = [];
  if (i < MIN_CANDLES - 1) return { score: 0, reasons };
  const c = candles[i];
  const add = (key: Reason['key'], points: number, value?: number) => reasons.push({ key, points, value });

  const e20 = ind.ema20[i]!;
  const e50 = ind.ema50[i]!;
  if (e20 > e50) add('emaUp', 25);
  else if (e20 < e50) add('emaDown', -25);

  const e200 = ind.ema200[i]!;
  if (c.close > e200) add('aboveLong', 20);
  else if (c.close < e200) add('belowLong', -20);

  const hist = ind.macd.hist[i]!;
  if (hist > 0) add('macdUp', 20);
  else if (hist < 0) add('macdDown', -20);

  const r = ind.rsi[i]!;
  if (r >= 70) add('rsiOverbought', -15, r);
  else if (r <= 30) add('rsiOversold', 15, r);
  else if (r >= 55) add('rsiStrong', 15, r);
  else if (r <= 45) add('rsiWeak', -15, r);

  if (c.close > ind.bands.upper[i]!) add('bbHigh', -10);
  else if (c.close < ind.bands.lower[i]!) add('bbLow', 10);

  const volRatio = c.volume / ind.volAvg[i]!;
  if (volRatio >= 1.5) {
    if (c.close > c.open) add('volUp', 10, volRatio);
    else if (c.close < c.open) add('volDown', -10, volRatio);
  }

  return { score: reasons.reduce((s, x) => s + x.points, 0), reasons };
}

export function verdictFor(score: number): Verdict {
  if (score >= 60) return 'strongBuy';
  if (score >= 30) return 'buy';
  if (score <= -60) return 'strongSell';
  if (score <= -30) return 'sell';
  return 'neutral';
}

const STOP_ATR = 1.5;
/** Round-trip exchange fee as a fraction of price (0.1% per side). */
const FEES = 0.002;

function planFor(score: number, entry: number, atrValue: number): Plan | null {
  const verdict = verdictFor(score);
  if (verdict === 'neutral' || !(atrValue > 0)) return null;
  const dir = score > 0 ? 1 : -1;
  const risk = STOP_ATR * atrValue;
  const plan: Plan = {
    side: dir > 0 ? 'long' : 'short',
    entry,
    stop: entry - dir * risk,
    tp1: entry + dir * risk,
    tp2: entry + dir * risk * 2,
  };
  // On very volatile coins a target can fall below zero; there is no sane plan then.
  return Math.min(plan.stop, plan.tp1, plan.tp2) > 0 ? plan : null;
}

/**
 * Replays the same rules over the loaded candles: enter at the close where a signal
 * appears, leave at the stop or at target 2, one trade at a time. When one candle
 * touches both, the stop is assumed to have been hit first.
 */
export function replay(candles: Candle[], ind: Indicators): History {
  let trades = 0;
  let wins = 0;
  let total = 0;
  let open: Plan | null = null;
  let prevSide: Plan['side'] | null = null;
  for (let i = MIN_CANDLES - 1; i < candles.length; i++) {
    const c = candles[i];
    if (open) {
      const long = open.side === 'long';
      const stopped = long ? c.low <= open.stop : c.high >= open.stop;
      const hit = long ? c.high >= open.tp2 : c.low <= open.tp2;
      if (stopped || hit) {
        const risk = Math.abs(open.entry - open.stop);
        const result = (stopped ? -1 : 2) - (open.entry * FEES) / risk;
        trades++;
        total += result;
        if (result > 0) wins++;
        open = null;
      }
    }
    const plan = planFor(scoreAt(candles, ind, i).score, c.close, ind.atr[i]!);
    const side = plan?.side ?? null;
    if (!open && plan && side !== prevSide) open = plan;
    prevSide = side;
  }
  return { trades, wins, avgR: trades ? total / trades : 0 };
}

/**
 * Analyses closed candles only, so a signal never changes while a candle is forming.
 * Returns null when the coin is too new to have enough history.
 */
export function analyze(all: Candle[]): Analysis | null {
  const candles = all.filter((c) => c.closed);
  if (candles.length < MIN_CANDLES) return null;
  const ind = computeIndicators(candles);
  const last = candles.length - 1;
  const { score, reasons } = scoreAt(candles, ind, last);
  const price = candles[last].close;
  const atrValue = ind.atr[last]!;
  return {
    score,
    verdict: verdictFor(score),
    reasons,
    plan: planFor(score, price, atrValue),
    levels: supportResistance(candles, price, atrValue * 0.5),
    history: replay(candles, ind),
  };
}
