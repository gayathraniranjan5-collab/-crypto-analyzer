import { supportResistance } from './indicators';
import type { Levels } from './indicators';
import { MIN_CANDLES, buildContext, priceMethods, swingsAt } from './methods';
import type { Context, MethodId, MethodResult } from './methods';
import type { Candle, Interval } from './types';

export type Verdict = 'strongBuy' | 'buy' | 'neutral' | 'sell' | 'strongSell';

export interface Plan {
  side: 'long' | 'short';
  entry: number;
  stop: number;
  tp1: number;
  tp2: number;
}

export interface History {
  trades: number;
  wins: number;
  /** Mean result in units of risk (R), after fees. */
  avgR: number;
}

export interface Analysis {
  score: number;
  verdict: Verdict;
  methods: MethodResult[];
  plan: Plan | null;
  levels: Levels;
  history: History;
}

const WEIGHTS: Record<MethodId, number> = {
  classical: 3, wyckoff: 2, volume: 2, elliott: 1, harmonic: 1,
  reversion: 1.5, quant: 1.5, derivatives: 1.5, onchain: 1, sentiment: 1,
};

/** Weighted average of the methods that have something to say. */
export function combine(methods: MethodResult[], interval: Interval): number {
  let sum = 0;
  let weights = 0;
  for (const m of methods) {
    if (m.score === null) continue;
    // Daily on-chain and sentiment readings say little about the next few hours.
    const slow = (m.id === 'onchain' || m.id === 'sentiment') && (interval === '15m' || interval === '1h');
    const w = WEIGHTS[m.id] * (slow ? 0.5 : 1);
    sum += m.score * w;
    weights += w;
  }
  return weights ? Math.round(sum / weights) : 0;
}

export function verdictFor(score: number): Verdict {
  if (score >= 50) return 'strongBuy';
  if (score >= 25) return 'buy';
  if (score <= -50) return 'strongSell';
  if (score <= -25) return 'sell';
  return 'neutral';
}

/** Round-trip exchange fee as a fraction of price (0.1% per side). */
const FEES = 0.002;

/**
 * Puts the stop just beyond the nearest structural level, and the targets at levels
 * worth at least 1 and 2 times the risk. Falls back to ATR distances without a level.
 */
export function planFor(score: number, entry: number, atr: number, levels: number[]): Plan | null {
  if (verdictFor(score) === 'neutral' || !(atr > 0)) return null;
  const dir = score > 0 ? 1 : -1;
  const ahead = levels.map((l) => (l - entry) * dir).sort((a, b) => a - b);
  const behind = ahead.map((d) => -d).reverse();
  const guard = behind.find((d) => d >= 0.8 * atr && d <= 2.5 * atr);
  const risk = guard === undefined ? 1.5 * atr : guard + 0.25 * atr;
  const near = ahead.find((d) => d >= risk && d < 2 * risk) ?? risk;
  const far = ahead.find((d) => d >= 2 * risk && d <= 4 * risk) ?? 2 * risk;
  const plan: Plan = {
    side: dir > 0 ? 'long' : 'short',
    entry,
    stop: entry - dir * risk,
    tp1: entry + dir * near,
    tp2: entry + dir * far,
  };
  // On very volatile coins a target can fall below zero; there is no sane plan then.
  return Math.min(plan.stop, plan.tp1, plan.tp2) > 0 ? plan : null;
}

function levelsAt(ctx: Context, i: number, methods: MethodResult[]) {
  const swings = swingsAt(ctx, i);
  const sr = supportResistance(swings, ctx.candles[i].close, ctx.ind.atr[i]! * 0.5);
  const recent = swings.slice(-8).map((s) => s.price);
  return { sr, all: [...sr.support, ...sr.resistance, ...recent, ...methods.flatMap((m) => m.levels)] };
}

/**
 * Replays methods 1-7 over the loaded candles: enter at the close where a signal
 * appears, leave at the stop or at target 2, one trade at a time. When one candle
 * touches both, the stop is assumed to have been hit first.
 */
export function replay(ctx: Context): History {
  const { candles, ind, interval } = ctx;
  let trades = 0;
  let wins = 0;
  let total = 0;
  let open: Plan | null = null;
  let prevSide = 0;
  for (let i = MIN_CANDLES - 1; i < candles.length; i++) {
    const c = candles[i];
    if (open) {
      const long = open.side === 'long';
      const stopped = long ? c.low <= open.stop : c.high >= open.stop;
      const hit = long ? c.high >= open.tp2 : c.low <= open.tp2;
      if (stopped || hit) {
        const risk = Math.abs(open.entry - open.stop);
        const gain = stopped ? -risk : Math.abs(open.tp2 - open.entry);
        const result = (gain - open.entry * FEES) / risk;
        trades++;
        total += result;
        if (result > 0) wins++;
        open = null;
      }
    }
    const methods = priceMethods(ctx, i);
    const score = combine(methods, interval);
    const side = verdictFor(score) === 'neutral' ? 0 : Math.sign(score);
    if (!open && side && side !== prevSide) open = planFor(score, c.close, ind.atr[i]!, levelsAt(ctx, i, methods).all);
    prevSide = side;
  }
  return { trades, wins, avgR: trades ? total / trades : 0 };
}

/** Scores the last completed candle, without the slower replay. Null for coins that are too new. */
export function evaluate(ctx: Context, external: MethodResult[] = []): Omit<Analysis, 'history'> | null {
  const last = ctx.candles.length - 1;
  if (ctx.candles.length < MIN_CANDLES) return null;
  const methods = [...priceMethods(ctx, last), ...external];
  const score = combine(methods, ctx.interval);
  const { sr, all } = levelsAt(ctx, last, methods);
  return {
    score,
    verdict: verdictFor(score),
    methods,
    plan: planFor(score, ctx.candles[last].close, ctx.ind.atr[last]!, all),
    levels: sr,
  };
}

/** Closed candles only, so a signal never changes while a candle is forming. */
export const closedContext = (candles: Candle[], interval: Interval) =>
  buildContext(candles.filter((c) => c.closed), interval);
