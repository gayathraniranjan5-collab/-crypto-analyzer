import type { Exchange } from './exchange';
import { closedContext, evaluate } from './signals';
import type { Verdict } from './signals';
import type { Interval, Ticker } from './types';

export interface ScanRow {
  ticker: Ticker;
  score: number;
  verdict: Verdict;
}

export interface ScanResult {
  rows: ScanRow[];
  failed: number;
}

const COINS = 50;
const PARALLEL = 6;

/** Scores the most traded coins. `onProgress` may return false to abandon the scan. */
export async function scan(
  exchange: Exchange,
  interval: Interval,
  onProgress: (done: number, total: number) => boolean,
): Promise<ScanResult | null> {
  const tickers = (await exchange.fetchTickers()).slice(0, COINS);
  const queue = [...tickers];
  const rows: ScanRow[] = [];
  let done = 0;
  let failed = 0;
  let cancelled = !onProgress(0, tickers.length);

  const worker = async () => {
    for (let t = queue.shift(); t && !cancelled; t = queue.shift()) {
      try {
        const result = evaluate(closedContext(await exchange.fetchCandles(t.symbol, interval, 500), interval));
        if (result) rows.push({ ticker: t, score: result.score, verdict: result.verdict });
      } catch {
        failed++;
      }
      if (!onProgress(++done, tickers.length)) cancelled = true;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (cancelled) return null;
  if (tickers.length && failed === tickers.length) throw new Error('Every coin failed to load');

  // Clearest signals first, in either direction; ties go to the more traded coin.
  rows.sort((a, b) => Math.abs(b.score) - Math.abs(a.score) || b.ticker.quoteVolume - a.ticker.quoteVolume);
  return { rows, failed };
}
