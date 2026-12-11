// Snapshot features and protocol classification for the token radar.
//
// The snapshot is the sealed DefiLlama fetch the bounty grades on. Every
// number the model uses is derived here from those ten fields: TVL, the
// seven day change, the listing date, the category and the chain list.
// Nothing is fetched and no protocol is named by hand.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export type Bucket = 'ranked' | 'live' | 'setAside';
export type Tier = 'watchlist' | 'adjacent' | 'early';

export interface Classified {
  p: Protocol;
  bucket: Bucket;
  tier: Tier | null;
  asideReason: string | null;
  priced: boolean;
}

const CATEGORY_CLASS = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

// A wrapped or staked product of a token that already trades is not a
// protocol waiting on its own launch, and neither is a second version of
// one. The order of the checks only decides which reason is printed.
export function asideReason(p: Protocol): string | null {
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return 'exchange product';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked product';
  if (VERSION_MARKER.test(p.name)) return 'version marker';
  if (p.category !== null && CATEGORY_CLASS.has(p.category)) return 'category class';
  return null;
}

export function classify(snap: Snapshot): Classified[] {
  const watch = new Set(snap.watchlist);
  return snap.protocols.map((p) => {
    const live = p.gecko_id !== null || p.symbol !== null;
    if (live) {
      // A market cap of -1 is DefiLlama's placeholder for "no price",
      // not a price; only a positive cap prices the model.
      return { p, bucket: 'live' as Bucket, tier: null, asideReason: null, priced: p.mcap_usd !== null && p.mcap_usd > 0 };
    }
    const reason = asideReason(p);
    if (reason !== null) {
      return { p, bucket: 'setAside' as Bucket, tier: null, asideReason: reason, priced: false };
    }
    const tier: Tier = watch.has(p.slug)
      ? 'watchlist'
      : p.tvl_usd >= snap.floor_usd
        ? 'adjacent'
        : 'early';
    return { p, bucket: 'ranked' as Bucket, tier, asideReason: null, priced: false };
  });
}

export const MACRO: Record<string, string> = {
  Lending: 'lending',
  CDP: 'lending',
  'Collateral Management': 'lending',
  Dexs: 'dex',
  'Liquidity Manager': 'dex',
  Yield: 'yield',
  'Yield Aggregator': 'yield',
  'Leveraged Farming': 'yield',
  'Risk Curators': 'yield',
  'Onchain Capital Allocator': 'yield',
  'Liquid Staking': 'staking',
  'Liquid Restaking': 'staking',
  Restaking: 'staking',
  'Staking Pool': 'staking',
  Bridge: 'bridge',
  'Canonical Bridge': 'bridge',
  'Cross Chain Bridge': 'bridge',
  CEX: 'cex',
  RWA: 'rwa',
  Derivatives: 'deriv',
  Options: 'deriv',
  'Basis Trading': 'deriv',
  'Prediction Market': 'deriv',
  Indexes: 'index',
  Payments: 'pay',
  Privacy: 'priv',
  'AI Agents': 'ai',
  'Decentralized AI': 'ai',
  Launchpad: 'launch',
  'Token Locker': 'lock',
  'NFT Marketplace': 'nft',
  Chain: 'chain',
  'Dual-Token Stablecoin': 'stable',
};

export function macroOf(category: string | null): string {
  if (category === null) return 'other';
  return MACRO[category] ?? 'other';
}

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
}

export interface Ctx {
  asOfDay: number;
  catTvl: Map<string, number>;
  catTvls: Map<string, number[]>;
  chainTvl: Map<string, number>;
}

export function buildCtx(snap: Snapshot): Ctx {
  const catTvl = new Map<string, number>();
  const catTvls = new Map<string, number[]>();
  const chainTvl = new Map<string, number>();
  for (const p of snap.protocols) {
    const cat = p.category ?? 'Uncategorized';
    catTvl.set(cat, (catTvl.get(cat) ?? 0) + p.tvl_usd);
    const arr = catTvls.get(cat) ?? [];
    arr.push(p.tvl_usd);
    catTvls.set(cat, arr);
    for (const c of p.chains) chainTvl.set(c, (chainTvl.get(c) ?? 0) + p.tvl_usd);
  }
  for (const arr of catTvls.values()) arr.sort((a, b) => a - b);
  return { asOfDay: dayNumber(snap.as_of), catTvl, catTvls, chainTvl };
}

export interface Feats {
  slug: string;
  lnTvl: number;
  g: number;
  gMiss: boolean;
  ageDays: number | null;
  lnAge: number;
  ageMiss: boolean;
  nChains: number;
  chainBand: number;
  ethFirst: number;
  solFirst: number;
  ethAny: number;
  solAny: number;
  btcAny: number;
  category: string;
  macro: string;
  catRankPct: number;
  catShare: number;
  chainShare: number;
  catCount: number;
}

export function chainBandOf(nChains: number): number {
  if (nChains <= 1) return 0;
  if (nChains === 2) return 1;
  if (nChains <= 5) return 2;
  if (nChains <= 15) return 3;
  return 4;
}

export const CHAIN_BAND_LABELS = ['1 chain', '2 chains', '3-5 chains', '6-15 chains', '16+ chains'];

export function featsOf(p: Protocol, ctx: Ctx): Feats {
  const cat = p.category ?? 'Uncategorized';
  const tvls = ctx.catTvls.get(cat) ?? [p.tvl_usd];
  let below = 0;
  for (const t of tvls) if (t < p.tvl_usd) below++;
  const catRankPct = tvls.length > 1 ? below / (tvls.length - 1) : 0.5;
  const catShare = p.tvl_usd / Math.max(1, ctx.catTvl.get(cat) ?? p.tvl_usd);
  let chainShare = 0;
  for (const c of p.chains) {
    const tot = ctx.chainTvl.get(c) ?? 0;
    if (tot > 0) chainShare = Math.max(chainShare, p.tvl_usd / tot);
  }
  const ageDays = p.listed_at === null ? null : ctx.asOfDay - dayNumber(p.listed_at);
  const gRaw = p.change_7d;
  return {
    slug: p.slug,
    lnTvl: Math.log(Math.max(1, p.tvl_usd)),
    g: gRaw === null ? 0 : Math.max(-60, Math.min(120, gRaw)) / 100,
    gMiss: gRaw === null,
    ageDays,
    lnAge: Math.log(Math.max(1, ageDays ?? 365)),
    ageMiss: ageDays === null,
    nChains: p.chains.length,
    chainBand: chainBandOf(p.chains.length),
    ethFirst: p.chains[0] === 'Ethereum' ? 1 : 0,
    solFirst: p.chains[0] === 'Solana' ? 1 : 0,
    ethAny: p.chains.includes('Ethereum') ? 1 : 0,
    solAny: p.chains.includes('Solana') ? 1 : 0,
    btcAny: p.chains.some((c) => c === 'Bitcoin' || c === 'BTC') ? 1 : 0,
    category: cat,
    macro: macroOf(p.category),
    catRankPct,
    catShare,
    chainShare,
    catCount: tvls.length,
  };
}

// Trapezoid weight in log-age space: zero before the first knot, a linear
// ramp in ln(days) up to the second, flat to the third, then down to zero
// at the fourth. The age window and the young weight share this shape.
export function trapWeight(ageDays: number | null, knots: [number, number, number, number]): number {
  if (ageDays === null) return 0;
  const la = Math.log(Math.max(1, ageDays));
  const [a, b, c, d] = knots.map((x) => Math.log(Math.max(1, x)));
  if (la < a || la > d) return 0;
  if (la < b) return (la - a) / (b - a);
  if (la <= c) return 1;
  return (d - la) / (d - c);
}

export function fmtUsd(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${Math.round(v)}`;
}
