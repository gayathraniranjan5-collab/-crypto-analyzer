export interface Candle {
  /** Open time, in milliseconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** False while the candle is still forming. */
  closed: boolean;
}

export type Interval = '15m' | '1h' | '4h' | '1d';
export const INTERVALS: Interval[] = ['15m', '1h', '4h', '1d'];

export interface Ticker {
  symbol: string;
  last: number;
  open: number;
  high: number;
  low: number;
  quoteVolume: number;
}
