import { methodText } from './i18n-methods';

export type Lang = 'si' | 'en';

const en = {
  tabAnalysis: 'Analysis',
  tabScanner: 'Scanner',
  switchLang: 'සිංහල',
  exchange: 'Exchange',
  live: 'Live',
  offline: 'Reconnecting…',
  loading: 'Loading…',
  loadError: 'Could not load market data. Check your internet connection, or pick the other exchange at the top.',
  retry: 'Try again',
  close: 'Close',
  searchCoin: 'Search coin (e.g. BTC)',
  noMatch: 'No coin found',
  strongBuy: 'Strong buy',
  buy: 'Buy',
  neutral: 'Wait',
  sell: 'Sell',
  strongSell: 'Strong sell',
  score: 'Score',
  bearish: 'Bearish',
  bullish: 'Bullish',
  neutralHint: 'The methods disagree or are weak. No clear direction right now.',
  closedOnly: 'Based on the last completed {tf} candle',
  tooNew: 'Not enough price history on this timeframe to analyse this coin. Try a shorter timeframe.',
  plan: 'Trade idea',
  long: 'Buy side (long)',
  short: 'Sell side (short)',
  entry: 'Entry',
  stop: 'Stop-loss',
  tp1: 'Target 1',
  tp2: 'Target 2',
  why: 'The 10 methods',
  agree: '{up} bullish, {down} bearish, {none} with no signal',
  noSignal: 'No signal',
  loadingMethods: 'Loading methods 8–10…',
  wait: 'No entry right now. Watch these levels:',
  watchUp: 'Buy idea if a candle closes above',
  watchDown: 'Sell idea if a candle closes below',
  planLines: 'Entry/SL/TP',
  scanNote: 'The scanner uses methods 1–7 only. Open a coin for all 10.',
  levels: 'Support / resistance',
  resistance: 'Resistance',
  support: 'Support',
  noLevels: 'No clear levels found nearby',
  history: 'How methods 1–7 did on this chart',
  historyNone: 'No completed signals in the loaded candles.',
  historyText: '{wins} of {trades} signals reached target 2 before the stop. Average result per trade: {avg}R after 0.2% fees.',
  historyNote: '1R is the amount risked down to the stop-loss. This is a small sample; the past does not predict the future.',
  bands: 'Bollinger',
  sr: 'Support/Res.',
  scan: 'Scan',
  scanning: 'Scanning… {n}/{total}',
  scanDone: '{n} coins with the highest 24h volume, scanned at {time}',
  scanFailed: '{n} could not be loaded',
  all: 'All',
  buys: 'Buy',
  sells: 'Sell',
  noResults: 'No coins with this signal right now',
  disclaimer: 'Signals are calculated from past prices and are often wrong. This is not financial advice. Never risk money you cannot afford to lose.',
};

export type Key = keyof typeof en;

const si: Record<Key, string> = {
  tabAnalysis: 'විශ්ලේෂණය',
  tabScanner: 'ස්කෑනර්',
  switchLang: 'English',
  exchange: 'Exchange එක',
  live: 'සජීවී',
  offline: 'නැවත සම්බන්ධ වෙමින්…',
  loading: 'පූරණය වෙමින්…',
  loadError: 'වෙළඳපොළ දත්ත ලබාගන්න බැරි වුණා. අන්තර්ජාල සම්බන්ධතාව බලන්න, නැත්නම් උඩින් අනිත් exchange එක තෝරන්න.',
  retry: 'නැවත උත්සාහ කරන්න',
  close: 'වසන්න',
  searchCoin: 'Coin එක සොයන්න (උදා: BTC)',
  noMatch: 'Coin එකක් හමු වුණේ නැහැ',
  strongBuy: 'ප්‍රබල මිලදී ගැනීම',
  buy: 'මිලදී ගන්න',
  neutral: 'රැඳී සිටින්න',
  sell: 'විකුණන්න',
  strongSell: 'ප්‍රබල විකිණීම',
  score: 'ලකුණු',
  bearish: 'පහළට',
  bullish: 'ඉහළට',
  neutralHint: 'Methods එකිනෙකට එකඟ නැහැ, නැත්නම් දුර්වලයි. දැනට පැහැදිලි දිශාවක් නැහැ.',
  closedOnly: 'අවසන් වූ {tf} candle එක මත පදනම්ව',
  tooNew: 'මේ කාල රාමුවේ මේ coin එක විශ්ලේෂණයට තරම් මිල ඉතිහාසයක් නැහැ. කෙටි කාල රාමුවක් තෝරන්න.',
  plan: 'ගනුදෙනු අදහස',
  long: 'මිලදී ගැනීමේ පැත්ත (long)',
  short: 'විකුණීමේ පැත්ත (short)',
  entry: 'ඇතුල් වීම (Entry)',
  stop: 'Stop-loss',
  tp1: 'ඉලක්කය 1',
  tp2: 'ඉලක්කය 2',
  why: 'Methods 10',
  agree: 'ඉහළට {up}, පහළට {down}, signal නැති {none}',
  noSignal: 'Signal නැහැ',
  loadingMethods: 'Methods 8–10 පූරණය වෙමින්…',
  wait: 'දැනට entry එකක් නැහැ. මේ මට්ටම් බලාගෙන ඉන්න:',
  watchUp: 'මීට ඉහළින් candle එකක් close වුණොත් buy අදහසක්',
  watchDown: 'මීට පහළින් candle එකක් close වුණොත් sell අදහසක්',
  planLines: 'Entry/SL/TP',
  scanNote: 'Scanner එක පාවිච්චි කරන්නේ methods 1–7 විතරයි. 10ම බලන්න coin එක open කරන්න.',
  levels: 'Support / Resistance',
  resistance: 'Resistance',
  support: 'Support',
  noLevels: 'ආසන්නයේ පැහැදිලි මට්ටම් නැහැ',
  history: 'මේ chart එකේ methods 1–7 ක්‍රියා කළ හැටි',
  historyNone: 'පූරණය කළ candles වල අවසන් වූ signals නැහැ.',
  historyText: 'Signals {trades}න් {wins}ක් stop-loss එකට කලින් ඉලක්කය 2ට ළඟා වුණා. ගනුදෙනුවක සාමාන්‍ය ප්‍රතිඵලය: 0.2% ගාස්තු අඩු කළ පසු {avg}R.',
  historyNote: '1R කියන්නේ stop-loss එක දක්වා අවදානමට දාන මුදල. මේක කුඩා නියැදියක්; අතීතයෙන් අනාගතය කියන්න බැහැ.',
  bands: 'Bollinger',
  sr: 'Support/Res.',
  scan: 'Scan කරන්න',
  scanning: 'Scan කරමින්… {n}/{total}',
  scanDone: 'පැය 24 volume එක වැඩිම coins {n}, {time}ට scan කළා',
  scanFailed: '{n}ක් ලබාගන්න බැරි වුණා',
  all: 'සියල්ල',
  buys: 'මිලදී ගන්න',
  sells: 'විකුණන්න',
  noResults: 'මේ signal එක තියෙන coins දැනට නැහැ',
  disclaimer: 'Signals ගණනය කරන්නේ අතීත මිල ගණන් වලින්, ඒවා බොහෝ විට වැරදෙන්න පුළුවන්. මේක මූල්‍ය උපදෙසක් නොවෙයි. නැති වුණොත් දරාගන්න බැරි මුදල් අවදානමට දාන්න එපා.',
};

const dictionaries: Record<Lang, Record<Key, string>> = { en, si };

let current: Lang = 'si';

export const lang = () => current;

export function setLang(l: Lang) {
  current = l;
}

export function t(key: Key, params: Record<string, string | number> = {}): string {
  return dictionaries[current][key].replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ''));
}

export const methodLabel = (key: string, params: Record<string, string> = {}): string =>
  methodText[key][current === 'si' ? 0 : 1].replace(/\{(\w+)\}/g, (_, name) => params[name] ?? '');
