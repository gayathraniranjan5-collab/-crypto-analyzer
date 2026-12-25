import {
  CandlestickSeries, ColorType, HistogramSeries, LineSeries, LineStyle, createChart,
} from 'lightweight-charts';
import type { IChartApi, IPriceLine, ISeriesApi, MouseEventParams, UTCTimestamp } from 'lightweight-charts';
import { formatPrice, priceDecimals } from './format';
import type { Levels, Series } from './indicators';
import type { Indicators } from './methods';
import type { Plan } from './signals';
import type { Candle, Interval } from './types';

export type Overlay = 'ema' | 'bands' | 'sr' | 'plan';

const UP = '#0aac23';
const DOWN = '#dc3c3d';
const COLORS = {
  ema20: '#338ced', ema50: '#e76624', ema200: '#9887ef', bands: '#9c9c9c',
  rsi: '#338ced', macd: '#338ced', macdSignal: '#e76624',
};

type LineKey = 'ema20' | 'ema50' | 'ema200' | 'upper' | 'lower' | 'rsi' | 'macd' | 'signal';

export class PriceChart {
  private chart: IChartApi;
  private candles: ISeriesApi<'Candlestick'>;
  private hist: ISeriesApi<'Histogram'>;
  private lines: Record<LineKey, ISeriesApi<'Line'>>;
  private priceLines: IPriceLine[] = [];
  private data: Candle[] = [];
  private ind: Indicators | null = null;
  private levels: Levels = { support: [], resistance: [] };
  private plan: Plan | null = null;
  private shown: Set<Overlay>;
  private indexByTime = new Map<number, number>();
  private hovered: number | null = null;
  private interval: Interval = '1h';
  private decimals = 2;

  constructor(el: HTMLElement, private legend: HTMLElement, shown: Set<Overlay>) {
    this.shown = shown;
    this.chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#191919' },
        textColor: '#9c9c9c',
        panes: { separatorColor: '#474747', enableResize: false },
      },
      grid: { vertLines: { visible: false }, horzLines: { color: '#303030' } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderColor: '#474747', timeVisible: true, rightOffset: 3 },
      // Let a vertical swipe on the chart scroll the page.
      handleScroll: { vertTouchDrag: false },
    });
    // Rising candles are hollow so direction does not depend on red/green vision.
    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: '#191919', borderUpColor: UP, wickUpColor: UP,
      downColor: DOWN, borderDownColor: DOWN, wickDownColor: DOWN,
    });
    const line = (color: string, pane: number, dashed = false) =>
      this.chart.addSeries(LineSeries, {
        color, lineWidth: 2, priceLineVisible: false, lastValueVisible: pane > 0,
        crosshairMarkerVisible: false, lineStyle: dashed ? LineStyle.Dashed : LineStyle.Solid,
      }, pane);
    const ema20 = line(COLORS.ema20, 0);
    const ema50 = line(COLORS.ema50, 0);
    const ema200 = line(COLORS.ema200, 0);
    const upper = line(COLORS.bands, 0, true);
    const lower = line(COLORS.bands, 0, true);
    const rsi = line(COLORS.rsi, 1);
    this.hist = this.chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, 2);
    const macd = line(COLORS.macd, 2);
    const signal = line(COLORS.macdSignal, 2);
    this.lines = { ema20, ema50, ema200, upper, lower, rsi, macd, signal };

    rsi.applyOptions({
      priceFormat: { type: 'price', precision: 0, minMove: 1 },
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 10, maxValue: 90 } }),
    });
    for (const price of [30, 70]) {
      rsi.createPriceLine({ price, color: '#666666', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false });
    }
    const [main, p1, p2] = this.chart.panes();
    main.setStretchFactor(6);
    p1.setStretchFactor(2);
    p2.setStretchFactor(2);

    this.chart.subscribeCrosshairMove((p: MouseEventParams) => {
      this.hovered = p.time === undefined ? null : (this.indexByTime.get(p.time as number) ?? null);
      this.drawLegend();
    });
    this.applyVisibility();
  }

  /** The chart library draws UTC, so intraday times are shifted to the phone's clock. */
  private at(c: Candle): UTCTimestamp {
    const shift = this.interval === '1d' ? 0 : new Date().getTimezoneOffset() * 60;
    return (c.time / 1000 - shift) as UTCTimestamp;
  }

  private values(ind: Indicators): Record<LineKey, Series> {
    return {
      ema20: ind.ema20, ema50: ind.ema50, ema200: ind.ema200,
      upper: ind.bands.upper, lower: ind.bands.lower,
      rsi: ind.rsi, macd: ind.macd.macd, signal: ind.macd.signal,
    };
  }

  private histPoint(i: number) {
    const value = this.ind!.macd.hist[i];
    const time = this.at(this.data[i]);
    return value === null ? { time } : { time, value, color: value >= 0 ? UP : DOWN };
  }

  setData(data: Candle[], ind: Indicators, interval: Interval, resetView: boolean) {
    this.data = data;
    this.ind = ind;
    this.interval = interval;
    this.hovered = null;
    this.indexByTime = new Map(data.map((c, i) => [this.at(c) as number, i]));
    this.decimals = priceDecimals(data.at(-1)?.close ?? 0);
    const format = { type: 'price' as const, precision: this.decimals, minMove: 10 ** -this.decimals };
    this.candles.applyOptions({ priceFormat: format });
    // MACD is a price difference, so it needs finer steps than the price itself.
    const fine = Math.min(10, this.decimals + 1);
    for (const s of [this.lines.macd, this.lines.signal, this.hist]) {
      s.applyOptions({ priceFormat: { type: 'price', precision: fine, minMove: 10 ** -fine } });
    }

    this.candles.setData(data.map((c) => ({ time: this.at(c), open: c.open, high: c.high, low: c.low, close: c.close })));
    for (const [key, series] of Object.entries(this.values(ind)) as [LineKey, Series][]) {
      this.lines[key].setData(series.map((value, i) => (value === null ? { time: this.at(data[i]) } : { time: this.at(data[i]), value })));
    }
    this.hist.setData(data.map((_, i) => this.histPoint(i)));
    if (resetView) {
      this.chart.priceScale('right').applyOptions({ autoScale: true });
      this.chart.timeScale().setVisibleLogicalRange({ from: data.length - 70, to: data.length + 3 });
    }
    this.drawLegend();
  }

  /** Redraws only the newest candle, after `data` and `ind` were updated for it. */
  updateLast(data: Candle[], ind: Indicators) {
    this.data = data;
    this.ind = ind;
    const i = data.length - 1;
    const c = data[i];
    const time = this.at(c);
    this.indexByTime.set(time, i);
    this.candles.update({ time, open: c.open, high: c.high, low: c.low, close: c.close });
    for (const [key, series] of Object.entries(this.values(ind)) as [LineKey, Series][]) {
      const value = series[i];
      if (value !== null) this.lines[key].update({ time, value });
    }
    this.hist.update(this.histPoint(i));
    this.drawLegend();
  }

  setLevels(levels: Levels, plan: Plan | null) {
    this.levels = levels;
    this.plan = plan;
    this.drawLevels();
  }

  toggle(overlay: Overlay) {
    if (!this.shown.delete(overlay)) this.shown.add(overlay);
    this.applyVisibility();
    this.drawLevels();
    this.drawLegend();
  }

  private applyVisibility() {
    const ema = this.shown.has('ema');
    const bands = this.shown.has('bands');
    for (const k of ['ema20', 'ema50', 'ema200'] as const) this.lines[k].applyOptions({ visible: ema });
    for (const k of ['upper', 'lower'] as const) this.lines[k].applyOptions({ visible: bands });
  }

  private drawLevels() {
    this.priceLines.forEach((l) => this.candles.removePriceLine(l));
    this.priceLines = [];
    const add = (price: number, title: string, color: string, lineStyle: LineStyle) =>
      this.priceLines.push(this.candles.createPriceLine({
        price, title, color, lineStyle, lineWidth: 1, axisLabelVisible: true,
      }));
    if (this.shown.has('sr')) {
      this.levels.resistance.forEach((p) => add(p, 'R', '#9c9c9c', LineStyle.LargeDashed));
      this.levels.support.forEach((p) => add(p, 'S', '#9c9c9c', LineStyle.LargeDashed));
    }
    if (this.shown.has('plan') && this.plan) {
      add(this.plan.entry, 'Entry', '#efefef', LineStyle.Solid);
      add(this.plan.stop, 'SL', DOWN, LineStyle.Solid);
      add(this.plan.tp1, 'TP1', UP, LineStyle.Solid);
      add(this.plan.tp2, 'TP2', UP, LineStyle.Solid);
    }
  }

  private drawLegend() {
    const i = this.hovered ?? this.data.length - 1;
    const c = this.data[i];
    if (!c || !this.ind) {
      this.legend.replaceChildren();
      return;
    }
    const p = (v: number | null) => (v === null ? '–' : formatPrice(v, this.decimals));
    const item = (label: string, value: string, color?: string) => {
      const el = document.createElement('span');
      if (color) {
        const key = document.createElement('i');
        key.style.background = color;
        el.append(key);
      }
      const b = document.createElement('b');
      b.textContent = value;
      el.append(`${label} `, b);
      return el;
    };
    const items = [item('O', p(c.open)), item('H', p(c.high)), item('L', p(c.low)), item('C', p(c.close))];
    if (this.shown.has('ema')) {
      items.push(
        item('EMA20', p(this.ind.ema20[i]), COLORS.ema20),
        item('EMA50', p(this.ind.ema50[i]), COLORS.ema50),
        item('EMA200', p(this.ind.ema200[i]), COLORS.ema200),
      );
    }
    if (this.shown.has('bands')) {
      items.push(item('BB', `${p(this.ind.bands.lower[i])} – ${p(this.ind.bands.upper[i])}`, COLORS.bands));
    }
    const fine = Math.min(10, this.decimals + 1);
    const m = (v: number | null) => (v === null ? '–' : v.toFixed(fine));
    items.push(
      item('RSI', this.ind.rsi[i]?.toFixed(0) ?? '–', COLORS.rsi),
      item('MACD', m(this.ind.macd.macd[i]), COLORS.macd),
      item('Signal', m(this.ind.macd.signal[i]), COLORS.macdSignal),
    );
    this.legend.replaceChildren(...items);
  }
}
