import { coinOf } from './exchange';
import type { Exchange } from './exchange';
import { getJson } from './http';
import type { Finding, MethodId, MethodResult } from './methods';

// Methods 8-10 need data that candles do not contain. Each source is optional:
// when one fails or does not cover a coin, its method is left out of the score.

function result(id: MethodId, findings: Finding[]): MethodResult {
  const sum = findings.reduce((s, f) => s + f.points, 0);
  return { id, score: Math.max(-100, Math.min(100, sum)), findings, levels: [] };
}

const unavailable = (id: MethodId, key: string): MethodResult =>
  ({ id, score: null, findings: [{ key, points: 0 }], levels: [] });

export interface DerivativesData {
  /** Rate per 8 hours, as a fraction. */
  funding: number;
  mark: number;
  index: number;
  /** Open interest and price change over the last 24 hours, in percent. */
  oiChange: number;
  priceChange: number;
  longShort: number;
}

export function scoreDerivatives(d: DerivativesData): MethodResult {
  const f: Finding[] = [];
  const oi = `${d.oiChange >= 0 ? '+' : ''}${d.oiChange.toFixed(1)}`;
  const up = d.priceChange >= 0;
  if (d.oiChange >= 2) f.push({ key: up ? 'oiUpPriceUp' : 'oiUpPriceDown', points: up ? 30 : -30, v: oi });
  else if (d.oiChange <= -2) f.push({ key: up ? 'oiDownPriceUp' : 'oiDownPriceDown', points: up ? -10 : 10, v: oi });
  else f.push({ key: 'oiFlat', points: 0, v: oi });

  // 0.01% per 8 hours is the exchange's normal rate.
  const funding = (d.funding * 100).toFixed(4);
  if (d.funding >= 0.0005) f.push({ key: 'fundingHigh', points: -30, v: funding });
  else if (d.funding <= -0.0001) f.push({ key: 'fundingLow', points: 25, v: funding });
  else f.push({ key: 'fundingNormal', points: 0, v: funding });

  const ratio = d.longShort.toFixed(2);
  if (d.longShort >= 2.5) f.push({ key: 'crowdLong', points: -20, v: ratio });
  else if (d.longShort <= 0.8) f.push({ key: 'crowdShort', points: 20, v: ratio });
  else f.push({ key: 'crowdEven', points: 0, v: ratio });

  const basis = (d.mark / d.index - 1) * 100;
  f.push({ key: 'basis', points: basis >= 0.1 ? 10 : basis <= -0.1 ? -10 : 0, v: basis.toFixed(3) });
  return result('derivatives', f);
}

async function derivatives(exchange: Exchange, symbol: string, priceChange: number): Promise<MethodResult> {
  try {
    const data = { ...(await exchange.fetchDerivatives(symbol)), priceChange };
    if (!Object.values(data).every(Number.isFinite)) throw new Error('Incomplete futures data');
    return scoreDerivatives(data);
  } catch {
    return unavailable('derivatives', 'noDerivatives');
  }
}

export interface ChainDay {
  time: string;
  AdrActCnt?: string;
  TxCnt?: string;
  CapMVRVCur?: string;
  FlowInExNtv?: string;
  FlowOutExNtv?: string;
}

/** Compares the last 7 days with the 21 days before them. */
export function scoreOnChain(days: ChainDay[]): MethodResult {
  const rows = [...days].sort((a, b) => a.time.localeCompare(b.time));
  const mean = (list: ChainDay[], k: keyof ChainDay) => {
    const v = list.filter((d) => d[k] !== undefined).map((d) => Number(d[k]));
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
  };
  const week = rows.slice(-7);
  const before = rows.slice(-28, -7);
  const f: Finding[] = [];
  const change = (k: keyof ChainDay) => (mean(week, k) / mean(before, k) - 1) * 100;
  const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;

  const inflow = mean(week, 'FlowInExNtv');
  const outflow = mean(week, 'FlowOutExNtv');
  const flow = ((inflow - outflow) / (inflow + outflow)) * 100;
  if (Number.isFinite(flow)) {
    const points = flow <= -3 ? 30 : flow >= 3 ? -30 : 0;
    f.push({ key: points > 0 ? 'flowOut' : points < 0 ? 'flowIn' : 'flowEven', points, v: Math.abs(flow).toFixed(1) });
  }
  const active = change('AdrActCnt');
  if (Number.isFinite(active)) f.push({ key: 'activeAddresses', points: active >= 5 ? 15 : active <= -5 ? -15 : 0, v: signed(active) });
  const tx = change('TxCnt');
  if (Number.isFinite(tx)) f.push({ key: 'network', points: tx >= 5 ? 10 : tx <= -5 ? -10 : 0, v: signed(tx) });
  const mvrv = Number(rows.at(-1)?.CapMVRVCur ?? NaN);
  if (Number.isFinite(mvrv)) {
    const points = mvrv < 1 ? 30 : mvrv > 3 ? -30 : 0;
    f.push({ key: points > 0 ? 'mvrvLow' : points < 0 ? 'mvrvHigh' : 'mvrvNormal', points, v: mvrv.toFixed(2) });
  }
  return f.length ? result('onchain', f) : unavailable('onchain', 'noOnChain');
}

async function onChain(symbol: string): Promise<MethodResult> {
  const asset = coinOf(symbol).toLowerCase();
  // Exchange flows are free only for Bitcoin and Ether.
  const flows = asset === 'btc' || asset === 'eth' ? ',FlowInExNtv,FlowOutExNtv' : '';
  try {
    const { data } = await getJson<{ data: ChainDay[] }>(
      'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics' +
      `?assets=${asset}&metrics=AdrActCnt,TxCnt,CapMVRVCur${flows}&frequency=1d&page_size=30`,
    );
    return scoreOnChain(data);
  } catch {
    return unavailable('onchain', 'noOnChain');
  }
}

export function scoreSentiment(value: number, weekAgo: number): MethodResult {
  const points = value <= 25 ? 40 : value <= 40 ? 15 : value >= 75 ? -40 : value >= 60 ? -15 : 0;
  const key = value <= 40 ? 'fear' : value >= 60 ? 'greed' : 'fngNeutral';
  return result('sentiment', [
    { key, points, v: String(value) },
    { key: 'fngWeek', points: 0, v: String(weekAgo) },
  ]);
}

async function sentiment(): Promise<MethodResult> {
  try {
    const { data } = await getJson<{ data: { value: string }[] }>('https://api.alternative.me/fng/?limit=8');
    const values = data.map((d) => Number(d.value));
    if (!values.length || !values.every(Number.isFinite)) throw new Error('Unexpected answer');
    return scoreSentiment(values[0], values.at(-1)!);
  } catch {
    return unavailable('sentiment', 'noSentiment');
  }
}

/** Methods 8-10. Never rejects. */
export const externalMethods = (exchange: Exchange, symbol: string, priceChange24h: number): Promise<MethodResult[]> =>
  Promise.all([derivatives(exchange, symbol, priceChange24h), onChain(symbol), sentiment()]);
