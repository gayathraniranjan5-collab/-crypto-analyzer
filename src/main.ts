import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { binance } from './binance';
import { bybit } from './bybit';
import { PriceChart } from './chart';
import type { Overlay } from './chart';
import { baseOf, matchSymbol } from './exchange';
import { formatPrice, formatSigned, percentChange, priceDecimals } from './format';
import { lang, methodLabel, setLang, t } from './i18n';
import type { Key } from './i18n';
import { scan } from './scanner';
import type { ScanResult } from './scanner';
import { externalMethods } from './external';
import { computeIndicators } from './methods';
import type { Context, MethodResult } from './methods';
import { closedContext, evaluate, replay } from './signals';
import type { Analysis, History, Verdict } from './signals';
import { INTERVALS } from './types';
import type { Candle, Interval, Ticker } from './types';

const HISTORY = 1000;
const EXCHANGES = { bybit, binance };
type ExchangeId = keyof typeof EXCHANGES;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function h(tag: string, className = '', ...children: (Node | string)[]): HTMLElement {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.append(...children);
  return el;
}

const saved = JSON.parse(localStorage.getItem('settings') ?? '{}');
const state = {
  exchange: (saved.exchange === 'binance' ? 'binance' : 'bybit') as ExchangeId,
  symbol: (saved.symbol ?? 'BTCUSDT') as string,
  interval: (INTERVALS.includes(saved.interval) ? saved.interval : '4h') as Interval,
  overlays: new Set<Overlay>(saved.chartLines ?? ['plan']),
  view: 'analysis' as 'analysis' | 'scanner',
  candles: [] as Candle[],
  context: null as Context | null,
  history: null as History | null,
  /** Methods 8-10; null while they load. */
  external: null as MethodResult[] | null,
  analysis: null as Analysis | null,
  openMethods: new Set<string>(),
  loading: true,
  failed: false,
  live: false,
  ticker: null as Ticker | null,
};
setLang(saved.lang === 'en' ? 'en' : 'si');

function save() {
  localStorage.setItem('settings', JSON.stringify({
    exchange: state.exchange, symbol: state.symbol, interval: state.interval, chartLines: [...state.overlays], lang: lang(),
  }));
}

const exchange = () => EXCHANGES[state.exchange];

const chart = new PriceChart($('chart'), $('legend'), state.overlays);

// ---------- Shared pieces ----------

const tone = (v: Verdict) => (v === 'neutral' ? 'flat' : v === 'buy' || v === 'strongBuy' ? 'up' : 'down');
const ARROWS = { up: '▲', down: '▼', flat: '■' };

function badge(verdict: Verdict) {
  const k = tone(verdict);
  return h('span', `badge ${k}`, `${ARROWS[k]} ${t(verdict)}`);
}

function chips<T extends string>(
  box: HTMLElement, options: readonly T[], isOn: (o: T) => boolean, label: (o: T) => string, pick: (o: T) => void,
) {
  box.replaceChildren(...options.map((o) => {
    const b = h('button', '', label(o));
    b.setAttribute('aria-pressed', String(isOn(o)));
    b.onclick = () => pick(o);
    return b;
  }));
}

// ---------- Analysis ----------

let stopStream = () => {};
/** Raised on every load, so late answers for a previous coin are ignored. */
let loadId = 0;

async function load(resetView = true) {
  const id = ++loadId;
  const { symbol, interval } = state;
  stopStream();
  state.failed = false;
  state.live = false;
  if (resetView) {
    state.loading = true;
    state.candles = [];
    state.analysis = null;
    state.external = null;
    state.ticker = null;
  }
  renderAnalysis();
  try {
    const candles = await exchange().fetchCandles(symbol, interval, HISTORY);
    if (id !== loadId) return;
    state.candles = candles;
    state.loading = false;
    refresh(resetView);
    renderAnalysis();
    void loadTicker();
    void loadExternal(id);
    startStream(id);
  } catch {
    if (id !== loadId) return;
    // The coin may simply not be listed on this exchange under that name.
    await updateTickers().catch(() => {});
    if (id !== loadId) return;
    const match = tickers.length ? matchSymbol(symbol, tickers) : symbol;
    if (match !== symbol) {
      state.symbol = match;
      save();
      void load();
      return;
    }
    state.loading = false;
    state.failed = true;
    renderAnalysis();
  }
}

function startStream(id: number) {
  stopStream = exchange().streamCandles(state.symbol, state.interval, {
    onCandle: (c) => id === loadId && onCandle(c),
    onReconnect: () => id === loadId && void load(false),
    onStatus: (live) => {
      if (id !== loadId) return;
      state.live = live;
      renderQuote();
    },
  });
}

function onCandle(c: Candle) {
  const last = state.candles.at(-1);
  if (!last || c.time < last.time) return;
  const isNew = c.time > last.time;
  if (isNew) {
    last.closed = true;
    state.candles.push(c);
  } else {
    state.candles[state.candles.length - 1] = c;
  }
  if (isNew || c.closed) {
    refresh(false);
    renderAnalysis();
    if (c.closed) void loadExternal(loadId);
  } else {
    chart.updateLast(state.candles, computeIndicators(state.candles));
    renderQuote();
  }
}

function refresh(resetView: boolean) {
  const { candles, interval } = state;
  chart.setData(candles, computeIndicators(candles), interval, resetView);
  state.context = closedContext(candles, interval);
  state.history = replay(state.context);
  updateAnalysis();
}

function updateAnalysis() {
  const result = evaluate(state.context!, state.external ?? []);
  state.analysis = result && { ...result, history: state.history! };
  chart.setLevels(result?.levels ?? { support: [], resistance: [] }, result?.plan ?? null);
}

async function loadExternal(id: number) {
  const { candles } = state;
  const last = candles.at(-1)!;
  const dayAgo = candles.filter((c) => c.time <= last.time - 86_400_000).at(-1) ?? candles[0];
  const external = await externalMethods(exchange(), state.symbol, percentChange(dayAgo.close, last.close));
  if (id !== loadId) return;
  state.external = external;
  updateAnalysis();
  renderAnalysis();
}

let tickers: Ticker[] = [];

async function updateTickers() {
  const from = exchange();
  const list = await from.fetchTickers();
  if (from !== exchange()) throw new Error('Exchange changed');
  tickers = list;
}

async function loadTicker() {
  const { symbol } = state;
  try {
    await updateTickers();
  } catch {
    return; // The 24h change is optional; the chart works without it.
  }
  if (symbol !== state.symbol) return;
  state.ticker = tickers.find((x) => x.symbol === symbol) ?? null;
  renderQuote();
}

function renderQuote() {
  const price = state.candles.at(-1)?.close;
  $('coin-name').textContent = baseOf(state.symbol);
  $('price').textContent = price === undefined ? '–' : `$${formatPrice(price)}`;
  const change = $('change');
  if (state.ticker && price !== undefined) {
    const pct = percentChange(state.ticker.open, price);
    change.textContent = `${formatSigned(pct, 2, '%')} (24h)`;
    change.className = pct >= 0 ? 'gain' : 'loss';
  } else {
    change.textContent = '';
  }
  const status = $('status');
  status.textContent = state.loading || state.failed ? '' : state.live ? `● ${t('live')}` : `○ ${t('offline')}`;
}

function card(title: string, ...children: (Node | string)[]) {
  return h('section', 'card', h('h2', '', title), ...children);
}

function definition(rows: [string, string][]) {
  const dl = h('dl');
  rows.forEach(([k, v]) => dl.append(h('div', '', h('dt', '', k), h('dd', '', v))));
  return dl;
}

function renderAnalysis() {
  renderQuote();
  $('error').hidden = !state.failed;
  $('error-text').textContent = t('loadError');
  $('retry').textContent = t('retry');

  const box = $('signal');
  const details = $('details');
  const a = state.analysis;
  box.hidden = state.failed && !a;
  document.querySelector<HTMLElement>('.chart-card')!.hidden = state.candles.length === 0;

  if (!a) {
    box.replaceChildren(h('p', 'muted', state.loading ? t('loading') : t('tooNew')));
    details.replaceChildren();
    return;
  }

  const meter = h('div', 'meter', h('i'));
  meter.setAttribute('role', 'img');
  meter.setAttribute('aria-label', `${t('score')} ${a.score}`);
  (meter.firstChild as HTMLElement).style.left = `${(a.score + 100) / 2}%`;
  box.replaceChildren(
    h('div', 'row', badge(a.verdict), h('span', 'score', `${t('score')} `, h('b', '', formatSigned(a.score, 0) || '0'))),
    meter,
    h('div', 'row muted ends', h('span', '', `−100 ${t('bearish')}`), h('span', '', `${t('bullish')} +100`)),
    h('p', 'muted', a.verdict === 'neutral' ? `${t('neutralHint')} ` : '', t('closedOnly', { tf: state.interval })),
  );

  const decimals = priceDecimals(state.candles.at(-1)!.close);
  const p = (v: number) => `$${formatPrice(v, decimals)}`;
  const cards: HTMLElement[] = [];

  if (a.plan) {
    const { plan } = a;
    const risk = Math.abs(plan.entry - plan.stop);
    const away = (v: number) => `${p(v)}  (${formatSigned(percentChange(plan.entry, v), 1, '%')})`;
    const target = (v: number) => `${away(v)}  ${(Math.abs(v - plan.entry) / risk).toFixed(1)}R`;
    cards.push(card(
      `${t('plan')}: ${t(plan.side)}`,
      definition([
        [t('entry'), p(plan.entry)],
        [t('stop'), away(plan.stop)],
        [t('tp1'), target(plan.tp1)],
        [t('tp2'), target(plan.tp2)],
      ]),
    ));
  } else {
    const watch: [string, string][] = [];
    if (a.levels.resistance.length) watch.push([t('watchUp'), p(a.levels.resistance[0])]);
    if (a.levels.support.length) watch.push([t('watchDown'), p(a.levels.support[0])]);
    if (watch.length) cards.push(card(t('plan'), h('p', 'muted', t('wait')), definition(watch)));
  }

  const up = a.methods.filter((m) => (m.score ?? 0) > 0).length;
  const down = a.methods.filter((m) => (m.score ?? 0) < 0).length;
  const methods = a.methods.map((m) => {
    const list = h('ul', 'reasons');
    for (const f of m.findings) {
      const text = methodLabel(f.key, { v: f.v ?? '', price: f.price === undefined ? '' : p(f.price) });
      list.append(h('li', '', h('span', '', text), h('b', f.points > 0 ? 'gain' : f.points < 0 ? 'loss' : 'muted', f.points ? formatSigned(f.points, 0) : '')));
    }
    const kind = !m.score ? 'muted' : m.score > 0 ? 'gain' : 'loss';
    const arrow = !m.score ? '' : m.score > 0 ? '▲ ' : '▼ ';
    const value = m.score === null ? t('noSignal') : arrow + (formatSigned(m.score, 0) || '0');
    const box = h('details', 'method', h('summary', '', h('span', '', methodLabel(m.id)), h('b', kind, value)), list) as HTMLDetailsElement;
    box.open = state.openMethods.has(m.id);
    box.ontoggle = () => {
      if (box.open) state.openMethods.add(m.id);
      else state.openMethods.delete(m.id);
    };
    return box;
  });
  cards.push(card(
    t('why'),
    h('p', 'muted', t('agree', { up, down, none: a.methods.length - up - down })),
    ...methods,
    ...(state.external ? [] : [h('p', 'muted', t('loadingMethods'))]),
  ));

  const levels: [string, string][] = [
    ...[...a.levels.resistance].reverse().map((v): [string, string] => [t('resistance'), p(v)]),
    ...a.levels.support.map((v): [string, string] => [t('support'), p(v)]),
  ];
  cards.push(card(t('levels'), levels.length ? definition(levels) : h('p', 'muted', t('noLevels'))));

  const { trades, wins, avgR } = a.history;
  cards.push(card(
    t('history'),
    ...(trades
      ? [h('p', '', t('historyText', { wins, trades, avg: formatSigned(avgR, 2) || '0' })), h('p', 'muted', t('historyNote'))]
      : [h('p', 'muted', t('historyNone'))]),
  ));
  details.replaceChildren(...cards);
}

function selectCoin(symbol: string, interval = state.interval) {
  state.symbol = symbol;
  state.interval = interval;
  save();
  renderControls();
  show('analysis');
  window.scrollTo(0, 0);
  void load();
}

// ---------- Coin picker ----------

const picker = $<HTMLDialogElement>('picker');
const search = $<HTMLInputElement>('search');

function coinRow(x: Ticker, extra: Node | null, pick: () => void) {
  const pct = percentChange(x.open, x.last);
  const b = h('button', '',
    h('span', 'name', baseOf(x.symbol), h('small', '', '/USDT')),
    h('span', 'nums', h('span', '', `$${formatPrice(x.last)}`), h('small', pct >= 0 ? 'gain' : 'loss', formatSigned(pct, 2, '%'))),
  );
  if (extra) b.append(extra);
  b.onclick = pick;
  return h('li', '', b);
}

function renderPicker(message?: string) {
  const q = search.value.trim().toUpperCase();
  const found = tickers.filter((x) => baseOf(x.symbol).includes(q));
  // An exact match goes first, however little it trades.
  found.sort((a, b) => Number(baseOf(b.symbol) === q) - Number(baseOf(a.symbol) === q));
  const rows = found.slice(0, 60).map((x) => coinRow(x, null, () => {
    picker.close();
    selectCoin(x.symbol);
  }));
  $('picker-list').replaceChildren(...(rows.length ? rows : [h('li', 'muted', message ?? t('noMatch'))]));
}

async function openPicker() {
  search.value = '';
  search.placeholder = t('searchCoin');
  $('picker-close').textContent = t('close');
  picker.showModal();
  if (tickers.length) {
    renderPicker();
    return;
  }
  renderPicker(t('loading'));
  try {
    await updateTickers();
    renderPicker();
  } catch {
    renderPicker(t('loadError'));
  }
}

// ---------- Scanner ----------

type Filter = 'all' | 'buys' | 'sells';
const scanner = {
  interval: '4h' as Interval,
  filter: 'all' as Filter,
  result: null as ScanResult | null,
  progress: null as [number, number] | null,
  failed: false,
  at: 0,
  id: 0,
};

async function runScan() {
  const id = ++scanner.id;
  Object.assign(scanner, { result: null, failed: false, progress: [0, 0] });
  renderScanner();
  try {
    const result = await scan(exchange(), scanner.interval, (done, total) => {
      if (id !== scanner.id) return false;
      scanner.progress = [done, total];
      renderScanStatus();
      return true;
    });
    if (id !== scanner.id || !result) return;
    scanner.result = result;
    scanner.at = Date.now();
  } catch {
    if (id !== scanner.id) return;
    scanner.failed = true;
  }
  scanner.progress = null;
  renderScanner();
}

function renderScanStatus() {
  const { result, progress, failed } = scanner;
  let text = '';
  if (failed) text = t('loadError');
  else if (progress) text = progress[1] ? t('scanning', { n: progress[0], total: progress[1] }) : t('loading');
  else if (result) {
    const time = new Date(scanner.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    text = t('scanDone', { n: result.rows.length, time });
    if (result.failed) text += ` · ${t('scanFailed', { n: result.failed })}`;
  }
  $('scan-status').textContent = text;
}

function renderScanner() {
  chips($('scan-intervals'), INTERVALS, (i) => i === scanner.interval, (i) => i, (i) => {
    scanner.interval = i;
    void runScan();
  });
  chips($('scan-filters'), ['all', 'buys', 'sells'] as const, (f) => f === scanner.filter, (f) => t(f), (f) => {
    scanner.filter = f;
    renderScanner();
  });
  const run = $<HTMLButtonElement>('scan-run');
  run.textContent = t('scan');
  run.disabled = scanner.progress !== null;
  renderScanStatus();

  const rows = (scanner.result?.rows ?? []).filter((r) => {
    if (scanner.filter === 'all') return true;
    return tone(r.verdict) === (scanner.filter === 'buys' ? 'up' : 'down');
  });
  const items = rows.map((r) => coinRow(
    r.ticker,
    h('span', 'verdict', badge(r.verdict), h('small', '', `${t('score')} ${formatSigned(r.score, 0) || '0'}`)),
    () => selectCoin(r.ticker.symbol, scanner.interval),
  ));
  if (scanner.result && !items.length) items.push(h('li', 'muted', t('noResults')));
  $('scan-list').replaceChildren(...items);
}

// ---------- Shell ----------

function show(view: typeof state.view) {
  state.view = view;
  for (const v of ['analysis', 'scanner'] as const) {
    $(`view-${v}`).hidden = v !== view;
    if (v === view) $(`tab-${v}`).setAttribute('aria-current', 'page');
    else $(`tab-${v}`).removeAttribute('aria-current');
  }
  if (view === 'scanner' && !scanner.result && !scanner.progress) void runScan();
}

function renderControls() {
  chips($('intervals'), INTERVALS, (i) => i === state.interval, (i) => i, (i) => {
    state.interval = i;
    save();
    renderControls();
    void load();
  });
  const names: Record<Overlay, string> = { plan: t('planLines'), ema: 'EMA', bands: t('bands'), sr: t('sr') };
  chips($('overlays'), ['plan', 'ema', 'bands', 'sr'] as const, (o) => state.overlays.has(o), (o) => names[o], (o) => {
    chart.toggle(o); // Updates state.overlays, which the chart shares.
    save();
    renderControls();
  });
}

function renderText() {
  document.documentElement.lang = lang();
  $('lang').textContent = t('switchLang');
  $('exchange').setAttribute('aria-label', t('exchange'));
  document.querySelectorAll<HTMLElement>('[data-t]').forEach((el) => {
    el.textContent = t(el.dataset.t as Key);
  });
  renderControls();
  renderAnalysis();
  renderScanner();
}

$('lang').onclick = () => {
  setLang(lang() === 'si' ? 'en' : 'si');
  save();
  renderText();
};
const exchangeSelect = $<HTMLSelectElement>('exchange');
exchangeSelect.append(...Object.entries(EXCHANGES).map(([id, x]) => new Option(x.name, id)));
exchangeSelect.value = state.exchange;
exchangeSelect.onchange = () => {
  state.exchange = exchangeSelect.value as ExchangeId;
  tickers = [];
  save();
  // Drop scan results that belong to the other exchange.
  scanner.id++;
  Object.assign(scanner, { result: null, progress: null, failed: false });
  renderScanner();
  if (state.view === 'scanner') void runScan();
  void load();
};
$('pick').onclick = () => void openPicker();
$('picker-close').onclick = () => picker.close();
search.oninput = () => renderPicker();
$('retry').onclick = () => void load();
$('scan-run').onclick = () => void runScan();
$('tab-analysis').onclick = () => show('analysis');
$('tab-scanner').onclick = () => show('scanner');

// Save data and battery in the background, and catch up on return.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopStream();
  else void load(state.candles.length === 0);
});

if (Capacitor.isNativePlatform()) {
  void App.addListener('backButton', () => {
    if (picker.open) picker.close();
    else if (state.view === 'scanner') show('analysis');
    else void App.minimizeApp();
  });
}

renderText();
show('analysis');
void load();
