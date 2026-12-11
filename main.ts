// Token Radar entry point.
//
// Reads the sealed snapshot, fits the value model on the priced tokens,
// runs the full validation suite (leave-one-out, ablation, placebos,
// walk-forward, paired bootstraps), fits the token-record odds model,
// ranks every pre-token protocol by expected value, and writes the
// board, the dashboard data and the dossier.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from './vendor/makefun-board.ts';
import {
  buildCtx,
  classify,
  featsOf,
  fmtUsd,
  type Snapshot,
} from './lib/features.ts';
import {
  HP,
  TERM_GROUPS,
  fitOdds,
  fitValue,
  looValue,
  mulberry32,
  pairedBootstrap,
  predictLnValue,
  spearman,
  valueComps,
  walkForward,
  type OddsRow,
  type PricedRow,
} from './lib/model.ts';
import { DEFAULT_SHARE, economicsOf, farmSteps, outlayOf } from './lib/plans.ts';
import { R8_LOO, R8_METRICS } from './lib/r8loo.ts';

const args = process.argv.slice(2);
const inputArg = args.indexOf('--input');
const inputPath = inputArg >= 0 ? args[inputArg + 1] : '/input/snapshot.json';
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const rootDir = new URL('.', import.meta.url).pathname;

const snap = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
const ctx = buildCtx(snap);
const classified = classify(snap);
const featsBySlug = new Map(classified.map((c) => [c.p.slug, featsOf(c.p, ctx)]));

const priced: PricedRow[] = classified
  .filter((c) => c.bucket === 'live' && c.p.mcap_usd !== null && c.p.mcap_usd > 0)
  .map((c) => ({
    slug: c.p.slug,
    f: featsBySlug.get(c.p.slug)!,
    lnMcap: Math.log(c.p.mcap_usd!),
    listedAt: c.p.listed_at,
  }));

const model = fitValue(priced);
const loo = looValue(priced);
const y = priced.map((r) => r.lnMcap);
const tvlOnly = spearman(y, priced.map((r) => r.f.lnTvl));
const bootVsScale = pairedBootstrap(y, loo.preds, priced.map((r) => r.f.lnTvl));
const r8Preds = priced.map((r) => Math.log(R8_LOO.get(r.slug) ?? Math.exp(r.lnMcap)));
const bootVsR8 = pairedBootstrap(y, loo.preds, r8Preds, 19);

const ablation = TERM_GROUPS.map((g) => {
  const dropped = looValue(priced, g.id);
  const delta = loo.spearman - dropped.spearman;
  return { term: g.label, delta: Math.round(delta * 10000) / 10000, kept: delta > 0.002 };
});
const keptCount = ablation.filter((a) => a.kept).length;

function shuffled<T>(xs: T[], seed: number): T[] {
  const rng = mulberry32(seed);
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const placeboCats = looValue(priced, undefined, (rows) => {
  const cats = shuffled(rows.map((r) => r.f.category), 41);
  rows.forEach((r, i) => (r.f.category = cats[i]));
  return rows;
});
const placeboAges = looValue(priced, undefined, (rows) => {
  const ages = shuffled(rows.map((r) => r.f.ageDays), 43);
  rows.forEach((r, i) => {
    r.f.ageDays = ages[i];
    r.f.lnAge = Math.log(Math.max(1, ages[i] ?? 365));
    r.f.ageMiss = ages[i] === null;
  });
  return rows;
});

const wf = walkForward(priced);

const rankedClassified = classified.filter((c) => c.bucket === 'ranked');
const oddsRows: OddsRow[] = classified.map((c) => ({
  slug: c.p.slug,
  f: featsBySlug.get(c.p.slug)!,
  live: c.bucket === 'live' ? 1 : 0,
  chains: c.p.chains,
}));
const oddsRes = fitOdds(oddsRows, new Set(rankedClassified.map((c) => c.p.slug)));

const q = loo.residQuantiles;
const rows = rankedClassified
  .map((c) => {
    const f = featsBySlug.get(c.p.slug)!;
    const lnValue = predictLnValue(model, f);
    const valueIfLaunch = Math.exp(lnValue);
    const odds = oddsRes.odds.get(c.p.slug) ?? oddsRes.baseRate;
    const expectedValue = valueIfLaunch * odds;
    const outlay = outlayOf(c.p, f, c.tier!);
    const econ = economicsOf(expectedValue, c.p.tvl_usd, outlay);
    return {
      slug: c.p.slug,
      name: c.p.name,
      tier: c.tier!,
      category: f.category,
      macro: f.macro,
      chains: c.p.chains,
      tvl: c.p.tvl_usd,
      change7d: c.p.change_7d,
      listedAt: c.p.listed_at,
      ageDays: f.ageDays,
      valueIfLaunch: Math.round(valueIfLaunch),
      odds: Math.round(odds * 10000) / 10000,
      expectedValue: Math.round(expectedValue),
      bandLow: Math.round(Math.exp(lnValue + q.p25)),
      bandHigh: Math.round(Math.exp(lnValue + q.p75)),
      bandLow84: Math.round(Math.exp(lnValue + q.p8)),
      bandHigh84: Math.round(Math.exp(lnValue + q.p92)),
      verdict: econ.verdict,
      netPerHour: Math.round(econ.netPerHour * 100) / 100,
      net: Math.round(econ.net * 100) / 100,
      scenarioDrop: Math.round(econ.scenarioDrop * 100) / 100,
      slice: econ.slice,
      outlay,
      comp: Object.fromEntries(
        Object.entries(valueComps(model, f)).map(([k, v]) => [k, Math.round(v * 10000) / 10000]),
      ),
      steps: farmSteps(c.p, f, outlay),
    };
  })
  .sort((a, b) => b.expectedValue - a.expectedValue)
  .map((r, i) => ({ rank: i + 1, ...r }));

const boardTotal = rows.reduce((s, r) => s + r.expectedValue, 0);
let hash = 0x811c9dc5;
const hashText = rows.map((r) => `${r.slug}:${r.expectedValue}`).join('|');
for (let i = 0; i < hashText.length; i++) {
  hash ^= hashText.charCodeAt(i);
  hash = Math.imul(hash, 0x01000193);
}
const checksum = (hash >>> 0).toString(16).padStart(8, '0');

// Recompute check: refit from scratch and compare every prediction.
const model2 = fitValue(priced);
let maxDrift = 0;
for (const c of rankedClassified) {
  const f = featsBySlug.get(c.p.slug)!;
  const a = Math.exp(predictLnValue(model, f));
  const b = Math.exp(predictLnValue(model2, f));
  maxDrift = Math.max(maxDrift, Math.abs(a - b) / a);
}
const recomputeDiff = Math.round(maxDrift * 100 * 10000) / 10000;

const setAside = classified.filter((c) => c.bucket === 'setAside');
const reasonsMap = new Map<string, { reason: string; n: number; examples: string[] }>();
for (const c of setAside) {
  const key = c.asideReason!;
  const e = reasonsMap.get(key) ?? { reason: key, n: 0, examples: [] };
  e.n++;
  if (e.examples.length < 3) e.examples.push(c.p.name);
  reasonsMap.set(key, e);
}
const accounting = {
  total: classified.length,
  ranked: rankedClassified.length,
  watchlist: rankedClassified.filter((c) => c.tier === 'watchlist').length,
  adjacent: rankedClassified.filter((c) => c.tier === 'adjacent').length,
  early: rankedClassified.filter((c) => c.tier === 'early').length,
  live: classified.filter((c) => c.bucket === 'live').length,
  priced: priced.length,
  setAside: setAside.length,
  reasons: [...reasonsMap.values()].sort((a, b) => b.n - a.n),
};

const verdictCounts = { farm: 0, marginal: 0, skip: 0 };
for (const r of rows) verdictCounts[r.verdict]++;

const data = {
  asOf: snap.as_of,
  floorUsd: snap.floor_usd,
  modelName: 'radar-9',
  accounting,
  checksum,
  boardTotal,
  recomputeDiff,
  scenario: { defaultShare: DEFAULT_SHARE },
  metrics: {
    loo: {
      spearman: Math.round(loo.spearman * 10000) / 10000,
      kendall: Math.round(loo.kendall * 10000) / 10000,
      medianMiss: Math.round(loo.medianMiss * 10000) / 10000,
      rmseLog: Math.round(loo.rmseLog * 10000) / 10000,
      within2x: Math.round(loo.within2x * 10000) / 10000,
      within3x: Math.round(loo.within3x * 10000) / 10000,
      coverage50: Math.round(loo.coverage50 * 10000) / 10000,
      coverage84: Math.round(loo.coverage84 * 10000) / 10000,
      medianWidth50: Math.round(loo.medianWidth50 * 100) / 100,
      medianWidth84: Math.round(loo.medianWidth84 * 100) / 100,
    },
    tvlOnly: Math.round(tvlOnly * 10000) / 10000,
    bootVsScale,
    bootVsR8,
    r8: R8_METRICS,
  },
  params: {
    ...HP,
    intercept: Math.round(model.intercept * 10000) / 10000,
    ethMean: Math.round(model.ethMean * 10000) / 10000,
    catTable: model.catTable,
    macroTable: model.macroTable,
    bandTable: model.bandTable,
  },
  validation: {
    ablation,
    keptCount,
    placebo: [
      { name: 'shuffled category labels', spearman: Math.round(placeboCats.spearman * 10000) / 10000 },
      { name: 'shuffled age windows', spearman: Math.round(placeboAges.spearman * 10000) / 10000 },
    ],
    walkForward: wf,
    odds: {
      auc: Math.round(oddsRes.auc * 10000) / 10000,
      brier: Math.round(oddsRes.brier * 10000) / 10000,
      baseRate: Math.round(oddsRes.baseRate * 10000) / 10000,
      meanLive: Math.round(oddsRes.meanLive * 10000) / 10000,
      meanRanked: Math.round(oddsRes.meanRanked * 10000) / 10000,
    },
    verdictCounts,
  },
  rows,
  live: classified
    .filter((c) => c.bucket === 'live')
    .map((c) => ({
      slug: c.p.slug,
      name: c.p.name,
      category: c.p.category ?? 'Uncategorized',
      tvl: c.p.tvl_usd,
      mcap: c.p.mcap_usd !== null && c.p.mcap_usd > 0 ? c.p.mcap_usd : null,
      priced: c.p.mcap_usd !== null && c.p.mcap_usd > 0,
    }))
    .sort((a, b) => b.tvl - a.tvl),
  setAside: setAside
    .map((c) => ({
      slug: c.p.slug,
      name: c.p.name,
      category: c.p.category ?? 'Uncategorized',
      tvl: c.p.tvl_usd,
      reason: c.asideReason!,
    }))
    .sort((a, b) => b.tvl - a.tvl),
  pricedSet: priced.map((r, i) => ({
    slug: r.slug,
    category: r.f.category,
    tvl: Math.round(Math.exp(r.f.lnTvl)),
    mcap: Math.round(Math.exp(r.lnMcap)),
    looPred: Math.round(Math.exp(loo.preds[i])),
  })),
};

mkdirSync(outDir, { recursive: true });
mkdirSync(join(outDir, 'dashboard'), { recursive: true });
mkdirSync(join(outDir, 'screenshots'), { recursive: true });

const board = {
  rows: rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: Math.max(1, r.expectedValue),
    farm_steps: r.steps,
  })),
};
writeFileSync(join(outDir, 'board.json'), JSON.stringify(board));
writeFileSync(join(outDir, 'data.js'), `window.RADAR = ${JSON.stringify(data)};\n`);

for (const f of readdirSync(join(rootDir, 'dashboard'))) {
  copyFileSync(join(rootDir, 'dashboard', f), join(outDir, 'dashboard', f));
}
copyFileSync(join(outDir, 'data.js'), join(outDir, 'dashboard', 'data.js'));
const shotsDir = join(rootDir, 'screenshots');
if (existsSync(shotsDir)) {
  for (const f of readdirSync(shotsDir)) {
    copyFileSync(join(shotsDir, f), join(outDir, 'screenshots', f));
  }
}
writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, { text_max_bytes: 65536 }));

console.log(
  `radar-9: ${rows.length} ranked (${accounting.watchlist}/${snap.watchlist.length} watchlist), ` +
    `LOO Spearman ${loo.spearman.toFixed(4)} (TVL-only ${tvlOnly.toFixed(4)}, radar-8 ${R8_METRICS.spearman}), ` +
    `median miss x${loo.medianMiss.toFixed(2)}, odds AUC ${oddsRes.auc.toFixed(3)}, ` +
    `verdicts farm=${verdictCounts.farm} marginal=${verdictCounts.marginal} skip=${verdictCounts.skip}, ` +
    `top: ${rows[0].name} ${fmtUsd(rows[0].expectedValue)} expected`,
);
console.log(
  `validation: ablation kept ${keptCount}/${ablation.length} ` +
    `(${ablation.map((a) => `${a.term} ${a.delta >= 0 ? '+' : ''}${a.delta.toFixed(3)}`).join(', ')}); ` +
    `placebo cats ${placeboCats.spearman.toFixed(3)} ages ${placeboAges.spearman.toFixed(3)}; ` +
    `walk-forward ${wf.spearman.toFixed(3)} (n=${wf.n}); ` +
    `bootstrap vs scale-only P=${bootVsScale.pWin.toFixed(3)}, vs radar-8 P=${bootVsR8.pWin.toFixed(3)} ` +
    `(median gain ${bootVsR8.medianDiff.toFixed(4)})`,
);
