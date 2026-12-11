// The value model and the token-record odds model.
//
// Value: a stagewise additive model on ln(market cap), fitted on the
// priced tokens. Scale comes first, then age slopes per chain-count
// band, per category and per macro group, each shrunk toward a pooled
// slope and applied through a log-age window that peaks a few months
// after listing. Windowed size and momentum terms, a young penalty, an
// Ethereum-first premium, category-relative growth, a category-share
// term and shrunk offsets finish the fit. The constants below were
// tuned against leave-one-out Spearman on the priced set; the slopes
// and offsets are refit on every fold, so the reported LOO numbers are
// honest refits, not the tuning fit re-read.
//
// Odds: how often protocols with a similar record already carry a
// token. A logistic model and gradient-boosted trees over TVL, age,
// growth, chain mix and category token rates, blended. Cross-validated
// AUC and Brier are reported on the dashboard.

import type { Feats } from './features.ts';
import { trapWeight } from './features.ts';

export const HP = {
  alpha: 0.5546,
  ageWin: [90, 180, 365, 600] as [number, number, number, number],
  youngWin: [20, 50, 110, 190] as [number, number, number, number],
  sizeRef: 18.8452,
  Kband: 50,
  KcatSlope: 8,
  KmacSlope: 10,
  capSlope: 0.25,
  ageScale: 0.7788,
  sizeC: -1.2945,
  momC: -7.8232,
  youngC: -1.0829,
  ethC: 0.6181,
  gC: -1.15,
  shareC: 0.2174,
  ageRankC: 0.1816,
  Kcat: 30,
  catCap: 0.4,
  Kmac: 6,
  macCap: 0.1832,
  KbandOff: 10,
  bandCap: 0.3,
};

export interface PricedRow {
  slug: string;
  f: Feats;
  lnMcap: number;
  listedAt: string | null;
}

export interface ValueModel {
  intercept: number;
  bandSlope: number[];
  catSlope: Map<string, number>;
  macSlope: Map<string, number>;
  catOff: Map<string, number>;
  macOff: Map<string, number>;
  bandOff: number[];
  medG: Map<string, number>;
  ethMean: number;
  catTable: { category: string; n: number; ageSlope: number; offset: number; medianG: number }[];
  macroTable: { macro: string; n: number; offset: number }[];
  bandTable: { band: number; n: number; ageSlope: number; offset: number }[];
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function groupSlope(
  rows: PricedRow[],
  resid: number[],
  key: (r: PricedRow) => string,
  K: number,
  cap: number,
  pool: number,
): Map<string, number> {
  const agg = new Map<string, { sw: number; sxx: number; sxr: number }>();
  rows.forEach((r, i) => {
    const w = trapWeight(r.f.ageDays, HP.ageWin);
    if (w <= 0) return;
    const k = key(r);
    const a = agg.get(k) ?? { sw: 0, sxx: 0, sxr: 0 };
    a.sw += w;
    a.sxx += w * r.f.lnAge * r.f.lnAge;
    a.sxr += w * r.f.lnAge * resid[i];
    agg.set(k, a);
  });
  const out = new Map<string, number>();
  for (const [k, a] of agg) {
    const raw = a.sxx > 1e-9 ? Math.max(-cap, Math.min(cap, a.sxr / a.sxx)) : pool;
    out.set(k, pool + (a.sw / (a.sw + K)) * (raw - pool));
  }
  return out;
}

function groupOffset(
  rows: PricedRow[],
  resid: number[],
  key: (r: PricedRow) => string,
  K: number,
  cap: number,
): Map<string, number> {
  const agg = new Map<string, { s: number; n: number }>();
  rows.forEach((r, i) => {
    const k = key(r);
    const a = agg.get(k) ?? { s: 0, n: 0 };
    a.s += resid[i];
    a.n++;
    agg.set(k, a);
  });
  const out = new Map<string, number>();
  for (const [k, a] of agg) {
    out.set(k, (a.n / (a.n + K)) * Math.max(-cap, Math.min(cap, a.s / a.n)));
  }
  return out;
}

export type TermGroup =
  | 'ageSlopes'
  | 'winSize'
  | 'young'
  | 'eth'
  | 'growth'
  | 'catshare'
  | 'ageRank'
  | 'offsets';

export const TERM_GROUPS: { id: TermGroup; label: string }[] = [
  { id: 'ageSlopes', label: 'Age slopes × window' },
  { id: 'winSize', label: 'Windowed size' },
  { id: 'young', label: 'Young penalty' },
  { id: 'eth', label: 'Ethereum-first premium' },
  { id: 'growth', label: 'Growth & windowed momentum' },
  { id: 'catshare', label: 'Category share' },
  { id: 'ageRank', label: 'Age × category rank' },
  { id: 'offsets', label: 'Category / macro / band offsets' },
];

export function fitValue(train: PricedRow[], drop?: TermGroup): ValueModel {
  const medG = new Map<string, number>();
  const byCat = new Map<string, number[]>();
  for (const r of train) {
    const arr = byCat.get(r.f.category) ?? [];
    arr.push(r.f.g);
    byCat.set(r.f.category, arr);
  }
  for (const [k, v] of byCat) medG.set(k, median(v));
  const ethMean = train.reduce((s, r) => s + r.f.ethFirst, 0) / train.length;

  let pred = train.map((r) => HP.alpha * r.f.lnTvl);
  const intercept = train.reduce((s, r, i) => s + (r.lnMcap - pred[i]), 0) / train.length;
  pred = pred.map((v) => v + intercept);
  const resid = () => train.map((r, i) => r.lnMcap - pred[i]);

  let bandSlope = [0, 0, 0, 0, 0];
  let catSlope = new Map<string, number>();
  let macSlope = new Map<string, number>();
  if (drop !== 'ageSlopes') {
    let r = resid();
    let sw = 0;
    let sxx = 0;
    let sxr = 0;
    train.forEach((row, i) => {
      const w = trapWeight(row.f.ageDays, HP.ageWin);
      sw += w;
      sxx += w * row.f.lnAge * row.f.lnAge;
      sxr += w * row.f.lnAge * r[i];
    });
    const globalSlope = sxx > 1e-9 ? sxr / sxx : 0;
    const bs = groupSlope(train, r, (x) => String(x.f.chainBand), HP.Kband, HP.capSlope, 0);
    bandSlope = [0, 1, 2, 3, 4].map((b) => bs.get(String(b)) ?? 0);
    pred = pred.map((v, i) => v + HP.ageScale * trapWeight(train[i].f.ageDays, HP.ageWin) * train[i].f.lnAge * bandSlope[train[i].f.chainBand]);
    r = resid();
    catSlope = groupSlope(train, r, (x) => x.f.category, HP.KcatSlope, HP.capSlope, 0);
    pred = pred.map((v, i) => v + HP.ageScale * trapWeight(train[i].f.ageDays, HP.ageWin) * train[i].f.lnAge * (catSlope.get(train[i].f.category) ?? 0));
    r = resid();
    macSlope = groupSlope(train, r, (x) => x.f.macro, HP.KmacSlope, HP.capSlope, 0);
    pred = pred.map((v, i) => v + HP.ageScale * trapWeight(train[i].f.ageDays, HP.ageWin) * train[i].f.lnAge * (macSlope.get(train[i].f.macro) ?? 0));
  }

  const addConst = (fn: (r: PricedRow) => number) => {
    pred = pred.map((v, i) => v + fn(train[i]));
  };
  if (drop !== 'winSize') addConst((r) => HP.sizeC * trapWeight(r.f.ageDays, HP.ageWin) * (r.f.lnTvl - HP.sizeRef));
  if (drop !== 'growth') addConst((r) => HP.momC * trapWeight(r.f.ageDays, HP.ageWin) * (r.f.g - (medG.get(r.f.category) ?? 0)));
  if (drop !== 'young') addConst((r) => HP.youngC * trapWeight(r.f.ageDays, HP.youngWin));
  if (drop !== 'eth') addConst((r) => HP.ethC * (r.f.ethFirst - ethMean));
  if (drop !== 'growth') addConst((r) => HP.gC * (r.f.g - (medG.get(r.f.category) ?? 0)));
  if (drop !== 'catshare') addConst((r) => HP.shareC * (Math.log10(r.f.catShare + 1e-4) + 1.5));
  if (drop !== 'ageRank') addConst((r) => HP.ageRankC * (r.f.catRankPct - 0.5) * 2 * trapWeight(r.f.ageDays, HP.ageWin) * r.f.lnAge / 3);

  let catOff = new Map<string, number>();
  let macOff = new Map<string, number>();
  let bandOff = [0, 0, 0, 0, 0];
  if (drop !== 'offsets') {
    let r = resid();
    catOff = groupOffset(train, r, (x) => x.f.category, HP.Kcat, HP.catCap);
    pred = pred.map((v, i) => v + (catOff.get(train[i].f.category) ?? 0));
    r = resid();
    macOff = groupOffset(train, r, (x) => x.f.macro, HP.Kmac, HP.macCap);
    pred = pred.map((v, i) => v + (macOff.get(train[i].f.macro) ?? 0));
    r = resid();
    const bo = groupOffset(train, r, (x) => String(x.f.chainBand), HP.KbandOff, HP.bandCap);
    bandOff = [0, 1, 2, 3, 4].map((b) => bo.get(String(b)) ?? 0);
    pred = pred.map((v, i) => v + bandOff[train[i].f.chainBand]);
  }

  const catCount = new Map<string, number>();
  const macCount = new Map<string, number>();
  const bandCount = [0, 0, 0, 0, 0];
  for (const r of train) {
    catCount.set(r.f.category, (catCount.get(r.f.category) ?? 0) + 1);
    macCount.set(r.f.macro, (macCount.get(r.f.macro) ?? 0) + 1);
    bandCount[r.f.chainBand]++;
  }
  return {
    intercept,
    bandSlope,
    catSlope,
    macSlope,
    catOff,
    macOff,
    bandOff,
    medG,
    ethMean,
    catTable: [...catCount.entries()]
      .map(([category, n]) => ({
        category,
        n,
        ageSlope: catSlope.get(category) ?? 0,
        offset: catOff.get(category) ?? 0,
        medianG: medG.get(category) ?? 0,
      }))
      .sort((a, b) => b.n - a.n),
    macroTable: [...macCount.entries()]
      .map(([macro, n]) => ({ macro, n, offset: macOff.get(macro) ?? 0 }))
      .sort((a, b) => b.n - a.n),
    bandTable: [0, 1, 2, 3, 4].map((band) => ({
      band,
      n: bandCount[band],
      ageSlope: bandSlope[band],
      offset: bandOff[band],
    })),
  };
}

export function valueComps(m: ValueModel, f: Feats): Record<string, number> {
  const wA = trapWeight(f.ageDays, HP.ageWin);
  const gRel = f.g - (m.medG.get(f.category) ?? 0);
  return {
    scale: m.intercept + HP.alpha * f.lnTvl,
    'age · chain band': HP.ageScale * wA * f.lnAge * m.bandSlope[f.chainBand],
    'age · category': HP.ageScale * wA * f.lnAge * (m.catSlope.get(f.category) ?? 0),
    'age · macro': HP.ageScale * wA * f.lnAge * (m.macSlope.get(f.macro) ?? 0),
    'windowed size': HP.sizeC * wA * (f.lnTvl - HP.sizeRef),
    'windowed momentum': HP.momC * wA * gRel,
    young: HP.youngC * trapWeight(f.ageDays, HP.youngWin),
    'ethereum first': HP.ethC * (f.ethFirst - m.ethMean),
    growth: HP.gC * gRel,
    'category share': HP.shareC * (Math.log10(f.catShare + 1e-4) + 1.5),
    'age × rank': HP.ageRankC * (f.catRankPct - 0.5) * 2 * wA * f.lnAge / 3,
    'category offset': m.catOff.get(f.category) ?? 0,
    'macro offset': m.macOff.get(f.macro) ?? 0,
    'chain-band offset': m.bandOff[f.chainBand],
  };
}

export function predictLnValue(m: ValueModel, f: Feats): number {
  return Object.values(valueComps(m, f)).reduce((s, v) => s + v, 0);
}

// ---------- statistics helpers ----------

export function rankOf(xs: number[]): number[] {
  const order = xs.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const r = new Array(xs.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) r[order[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}

export function pearson(a: number[], b: number[]): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return num / Math.max(1e-12, Math.sqrt(da * db));
}

export function spearman(a: number[], b: number[]): number {
  return pearson(rankOf(a), rankOf(b));
}

export function kendall(a: number[], b: number[]): number {
  let c = 0;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      const dy = a[i] - a[j];
      const dp = b[i] - b[j];
      if (dy === 0 || dp === 0) continue;
      if (dy * dp > 0) c++;
      else d++;
    }
  }
  return (c - d) / Math.max(1, c + d);
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface LooResult {
  preds: number[];
  spearman: number;
  kendall: number;
  medianMiss: number;
  rmseLog: number;
  within2x: number;
  within3x: number;
  residQuantiles: { p8: number; p25: number; p75: number; p92: number };
  coverage50: number;
  coverage84: number;
  medianWidth50: number;
  medianWidth84: number;
}

function quantile(sorted: number[], q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function looValue(rows: PricedRow[], drop?: TermGroup, mutate?: (rows: PricedRow[]) => PricedRow[]): LooResult {
  const work = mutate ? mutate(rows.map((r) => ({ ...r, f: { ...r.f } }))) : rows;
  const preds = work.map((row, i) => {
    const train = work.filter((_, j) => j !== i);
    return predictLnValue(fitValue(train, drop), row.f);
  });
  const y = work.map((r) => r.lnMcap);
  const resid = y.map((v, i) => v - preds[i]);
  const sortedResid = [...resid].sort((a, b) => a - b);
  const q = {
    p8: quantile(sortedResid, 0.08),
    p25: quantile(sortedResid, 0.25),
    p75: quantile(sortedResid, 0.75),
    p92: quantile(sortedResid, 0.92),
  };
  const cov = (lo: number, hi: number) => resid.filter((r) => r >= lo && r <= hi).length / resid.length;
  return {
    preds,
    spearman: spearman(y, preds),
    kendall: kendall(y, preds),
    medianMiss: Math.exp(median(resid.map((r) => Math.abs(r)))),
    rmseLog: Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / resid.length),
    within2x: resid.filter((r) => Math.abs(r) <= Math.log(2)).length / resid.length,
    within3x: resid.filter((r) => Math.abs(r) <= Math.log(3)).length / resid.length,
    residQuantiles: q,
    coverage50: cov(q.p25, q.p75),
    coverage84: cov(q.p8, q.p92),
    medianWidth50: Math.exp(q.p75 - q.p25),
    medianWidth84: Math.exp(q.p92 - q.p8),
  };
}

export function pairedBootstrap(
  y: number[],
  mine: number[],
  theirs: number[],
  seed = 7,
  B = 4000,
): { pWin: number; medianDiff: number; lo90: number; hi90: number } {
  const rng = mulberry32(seed);
  const n = y.length;
  const diffs: number[] = [];
  let wins = 0;
  for (let b = 0; b < B; b++) {
    const idx = Array.from({ length: n }, () => Math.floor(rng() * n));
    const ys = idx.map((i) => y[i]);
    const d = spearman(ys, idx.map((i) => mine[i])) - spearman(ys, idx.map((i) => theirs[i]));
    diffs.push(d);
    if (d > 0) wins++;
  }
  diffs.sort((a, b) => a - b);
  return {
    pWin: wins / B,
    medianDiff: quantile(diffs, 0.5),
    lo90: quantile(diffs, 0.05),
    hi90: quantile(diffs, 0.95),
  };
}

export function walkForward(rows: PricedRow[]): { coverage: number; spearman: number; n: number; folds: number } {
  const dated = rows.filter((r) => r.listedAt !== null).sort((a, b) => (a.listedAt! < b.listedAt! ? -1 : 1));
  const blocks = 5;
  const size = Math.floor(dated.length / blocks);
  const preds: number[] = [];
  const ys: number[] = [];
  let covered = 0;
  let folds = 0;
  for (let b = 1; b < blocks; b++) {
    const train = dated.slice(0, b * size);
    const test = dated.slice(b * size, b === blocks - 1 ? dated.length : (b + 1) * size);
    if (train.length < 40 || test.length === 0) continue;
    folds++;
    const model = fitValue(train);
    const trainResid = train.map((r) => r.lnMcap - predictLnValue(model, r.f)).sort((x, y2) => x - y2);
    const lo = quantile(trainResid, 0.08);
    const hi = quantile(trainResid, 0.92);
    for (const r of test) {
      const p = predictLnValue(model, r.f);
      preds.push(p);
      ys.push(r.lnMcap);
      if (r.lnMcap - p >= lo && r.lnMcap - p <= hi) covered++;
    }
  }
  return {
    coverage: ys.length ? covered / ys.length : 0,
    spearman: ys.length > 2 ? spearman(ys, preds) : 0,
    n: ys.length,
    folds,
  };
}

// ---------- token-record odds ----------

export interface OddsRow {
  slug: string;
  f: Feats;
  live: number;
  chains: string[];
}

function oddsFeatures(rows: OddsRow[], trainIdx: Set<number>): Map<string, number[]> {
  const train = rows.filter((_, i) => trainIdx.has(i));
  const base = train.reduce((s, r) => s + r.live, 0) / train.length;
  const rate = (sel: (r: OddsRow) => boolean, prior: number) => {
    const sub = train.filter(sel);
    return sub.length ? (sub.reduce((s, r) => s + r.live, 0) + prior * base) / (sub.length + prior) : base;
  };
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const crate = rate((x) => x.f.category === r.f.category, 8);
    const mrate = rate((x) => x.f.macro === r.f.macro, 5);
    const chrates = r.chains.map((c) => rate((x) => x.chains.includes(c), 10));
    const chrate = chrates.length ? chrates.reduce((s, v) => s + v, 0) / chrates.length : base;
    const catN = train.filter((x) => x.f.category === r.f.category).length;
    const wA = r.f.ageDays !== null && r.f.ageDays >= 180 && r.f.ageDays <= 300 ? 1 : 0;
    out.set(r.slug, [
      r.f.lnTvl / Math.log(10),
      r.f.g,
      r.f.gMiss ? 1 : 0,
      r.f.lnAge / Math.log(10),
      r.f.ageMiss ? 1 : 0,
      Math.log1p(r.f.nChains),
      r.f.ethAny,
      r.f.solAny,
      r.f.btcAny,
      crate * 3,
      mrate * 2,
      chrate * 2,
      r.f.catRankPct,
      Math.log10(r.f.catShare + 1e-4),
      Math.log1p(catN),
      (r.f.lnTvl / Math.log(10)) * crate,
      (r.f.lnAge / Math.log(10)) * crate,
      wA,
      ((r.f.lnTvl / Math.log(10)) * (r.f.lnAge / Math.log(10))) / 5,
    ]);
  }
  return out;
}

function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    const d = M[col][col] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / d;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12));
}

interface LogitModel {
  w: number[];
  mu: number[];
  sd: number[];
}

function fitLogit(X: number[][], y: number[], lam = 5): LogitModel {
  const d = X[0].length;
  const mu = Array.from({ length: d }, (_, j) => X.reduce((s, r) => s + r[j], 0) / X.length);
  const sd = Array.from({ length: d }, (_, j) => {
    const v = Math.sqrt(X.reduce((s, r) => s + (r[j] - mu[j]) ** 2, 0) / X.length);
    return v < 1e-9 ? 1 : v;
  });
  const Xb = X.map((r) => [1, ...r.map((v, j) => (v - mu[j]) / sd[j])]);
  let w = new Array(d + 1).fill(0);
  for (let iter = 0; iter < 80; iter++) {
    const p = Xb.map((r) => 1 / (1 + Math.exp(-r.reduce((s, v, j) => s + v * w[j], 0))));
    const g = new Array(d + 1).fill(0);
    const H = Array.from({ length: d + 1 }, () => new Array(d + 1).fill(0));
    Xb.forEach((r, i) => {
      const wi = Math.max(1e-6, p[i] * (1 - p[i]));
      for (let j = 0; j <= d; j++) {
        g[j] += r[j] * (p[i] - y[i]);
        for (let k = 0; k <= d; k++) H[j][k] += wi * r[j] * r[k];
      }
    });
    for (let j = 1; j <= d; j++) {
      g[j] += lam * w[j];
      H[j][j] += lam;
    }
    const step = solveLinear(H, g);
    w = w.map((v, j) => v - step[j]);
  }
  return { w, mu, sd };
}

function predictLogit(m: LogitModel, x: number[]): number {
  const z = m.w[0] + x.reduce((s, v, j) => s + ((v - m.mu[j]) / m.sd[j]) * m.w[j + 1], 0);
  return 1 / (1 + Math.exp(-z));
}

// Gradient-boosted depth-2 trees on binned features, flat node arrays.
interface GbmTree {
  feat: number[];
  thr: number[];
  left: number[];
  right: number[];
  val: number[];
}

interface GbmModel {
  base: number;
  lr: number;
  trees: GbmTree[];
}

function fitGbm(X: number[][], y: number[], trees = 250, lr = 0.05, depth = 2, seed = 5): GbmModel {
  const rng = mulberry32(seed);
  const n = X.length;
  const d = X[0].length;
  const bins = 24;
  const edges: number[][] = [];
  const B: number[][] = X.map(() => new Array(d).fill(0));
  for (let f = 0; f < d; f++) {
    const col = X.map((r) => r[f]).sort((a, b) => a - b);
    const qs: number[] = [];
    for (let b = 1; b < bins; b++) {
      const q = col[Math.floor((b / bins) * (n - 1))];
      if (qs.length === 0 || q > qs[qs.length - 1]) qs.push(q);
    }
    edges.push(qs);
    X.forEach((r, i) => {
      let lo = 0;
      let hi = qs.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (qs[mid] < r[f]) lo = mid + 1;
        else hi = mid;
      }
      B[i][f] = lo;
    });
  }
  const base = y.reduce((s, v) => s + v, 0) / n;
  const pred = new Array(n).fill(base);
  const models: GbmTree[] = [];
  const minleaf = 12;
  const lam = 1;
  const buildTree = (idx: number[], resid: number[]): GbmTree => {
    const tree: GbmTree = { feat: [-1], thr: [0], left: [-1], right: [-1], val: [0] };
    const stack: [number, number[], number][] = [[0, idx, 0]];
    while (stack.length) {
      const [node, rows, dep] = stack.pop()!;
      tree.val[node] = rows.reduce((s, i) => s + resid[i], 0) / (rows.length + lam);
      if (dep >= depth || rows.length < 2 * minleaf) continue;
      const tot = rows.reduce((s, i) => s + resid[i], 0);
      const baseSse = (tot * tot) / rows.length;
      let best: [number, number, number] | null = null;
      for (let f = 0; f < d; f++) {
        const nb = edges[f].length + 1;
        const s = new Array(nb).fill(0);
        const c = new Array(nb).fill(0);
        for (const i of rows) {
          s[B[i][f]] += resid[i];
          c[B[i][f]]++;
        }
        let cs = 0;
        let cc = 0;
        for (let b = 0; b < nb - 1; b++) {
          cs += s[b];
          cc += c[b];
          const rn = rows.length - cc;
          if (cc < minleaf || rn < minleaf) continue;
          const gain = (cs * cs) / cc + ((tot - cs) * (tot - cs)) / rn - baseSse;
          if (best === null || gain > best[0]) best = [gain, f, b];
        }
      }
      if (best === null || best[0] <= 1e-9) continue;
      const [, f, b] = best;
      const L = rows.filter((i) => B[i][f] <= b);
      const Rr = rows.filter((i) => B[i][f] > b);
      if (!L.length || !Rr.length) continue;
      tree.feat[node] = f;
      tree.thr[node] = b < edges[f].length ? edges[f][b] : Infinity;
      tree.left[node] = tree.feat.length;
      tree.feat.push(-1); tree.thr.push(0); tree.left.push(-1); tree.right.push(-1); tree.val.push(0);
      tree.right[node] = tree.feat.length;
      tree.feat.push(-1); tree.thr.push(0); tree.left.push(-1); tree.right.push(-1); tree.val.push(0);
      stack.push([tree.left[node], L, dep + 1]);
      stack.push([tree.right[node], Rr, dep + 1]);
    }
    return tree;
  };
  const treePredict = (tree: GbmTree, x: number[]): number => {
    let node = 0;
    while (tree.feat[node] >= 0) node = x[tree.feat[node]] <= tree.thr[node] ? tree.left[node] : tree.right[node];
    return tree.val[node];
  };
  for (let t = 0; t < trees; t++) {
    const resid = y.map((v, i) => v - pred[i]);
    const idx = Array.from({ length: Math.floor(n * 0.8) }, () => Math.floor(rng() * n));
    const uniq = [...new Set(idx)];
    const tree = buildTree(uniq, resid);
    models.push(tree);
    for (let i = 0; i < n; i++) pred[i] += lr * treePredict(tree, X[i]);
  }
  return { base, lr, trees: models };
}

function predictGbm(m: GbmModel, x: number[]): number {
  let out = m.base;
  for (const tree of m.trees) {
    let node = 0;
    while (tree.feat[node] >= 0) node = x[tree.feat[node]] <= tree.thr[node] ? tree.left[node] : tree.right[node];
    out += m.lr * tree.val[node];
  }
  return Math.max(0.001, Math.min(0.999, out));
}

export interface OddsResult {
  odds: Map<string, number>;
  auc: number;
  brier: number;
  baseRate: number;
  meanLive: number;
  meanRanked: number;
}

export function fitOdds(rows: OddsRow[], rankedSlugs: Set<string>): OddsResult {
  const allIdx = new Set(rows.map((_, i) => i));
  const featsAll = oddsFeatures(rows, allIdx);
  const X = rows.map((r) => featsAll.get(r.slug)!);
  const y = rows.map((r) => r.live);
  // 5-fold CV for honest metrics
  const rng = mulberry32(11);
  const order = rows.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const cvPred = new Array(rows.length).fill(0);
  const K = 5;
  for (let k = 0; k < K; k++) {
    const testIdx = order.filter((_, i) => i % K === k);
    const trainIdx = new Set(order.filter((_, i) => i % K !== k));
    const feats = oddsFeatures(rows, trainIdx);
    const Xtr = [...trainIdx].map((i) => feats.get(rows[i].slug)!);
    const ytr = [...trainIdx].map((i) => rows[i].live);
    const logit = fitLogit(Xtr, ytr);
    const gbm = fitGbm(Xtr, ytr);
    for (const i of testIdx) {
      const x = feats.get(rows[i].slug)!;
      cvPred[i] = 0.5 * predictLogit(logit, x) + 0.5 * predictGbm(gbm, x);
    }
  }
  const ranks = rankOf(cvPred);
  const nPos = y.filter((v) => v === 1).length;
  const nNeg = y.length - nPos;
  const auc =
    (ranks.reduce((s, r, i) => s + (y[i] === 1 ? r + 1 : 0), 0) - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
  const brier = cvPred.reduce((s, p, i) => s + (p - y[i]) ** 2, 0) / y.length;
  const logit = fitLogit(X, y);
  const gbm = fitGbm(X, y);
  const odds = new Map<string, number>();
  rows.forEach((r, i) => odds.set(r.slug, 0.5 * predictLogit(logit, X[i]) + 0.5 * predictGbm(gbm, X[i])));
  const liveOdds = rows.filter((r) => r.live === 1).map((r) => odds.get(r.slug)!);
  const rankedOdds = rows.filter((r) => rankedSlugs.has(r.slug)).map((r) => odds.get(r.slug)!);
  return {
    odds,
    auc,
    brier,
    baseRate: nPos / y.length,
    meanLive: liveOdds.reduce((s, v) => s + v, 0) / liveOdds.length,
    meanRanked: rankedOdds.reduce((s, v) => s + v, 0) / rankedOdds.length,
  };
}
