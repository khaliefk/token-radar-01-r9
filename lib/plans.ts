// Farm plans and the economics behind each verdict.
//
// A plan is priced the way a farmer would price it: capital parked, gas
// per action on the protocol's cheapest chain class, a weekly cadence
// kept for a fixed number of weeks, and the hands-on minutes that takes.
// The verdict then compares the scenario drop against that outlay. The
// scenario is stated on the dashboard: farmers collectively receive a
// share of the token's value at launch, and one farmer's slice of that
// pool scales with the capital they park against a pool reference tied
// to the protocol's TVL. It is a scenario, not a promise.

import type { Feats, Protocol, Tier } from './features.ts';

export interface Outlay {
  capital: number;
  gasPerAction: number;
  actionsPerWeek: number;
  weeks: number;
  gasTotal: number;
  total: number;
  hours: number;
}

export interface Economics {
  expectedValue: number;
  slice: number;
  scenarioDrop: number;
  net: number;
  netPerHour: number;
  verdict: 'farm' | 'marginal' | 'skip';
}

export const DEFAULT_SHARE = 0.03;

function gasClass(p: Protocol): number {
  const first = p.chains[0] ?? '';
  if (first === 'Ethereum') return 4.8;
  if (first === 'Solana') return 0.05;
  if (['Base', 'Arbitrum', 'Optimism', 'Polygon', 'BSC', 'Binance', 'Avalanche'].includes(first)) return 0.35;
  if (first === 'Bitcoin' || first === 'BTC') return 2.4;
  return 0.8;
}

export function outlayOf(p: Protocol, f: Feats, tier: Tier): Outlay {
  const pct = f.catRankPct;
  const baseCapital = tier === 'watchlist' ? 120 : tier === 'adjacent' ? 90 : 60;
  const capital = Math.round((baseCapital * (0.6 + pct)) / 5) * 5;
  const gasPerAction = gasClass(p);
  const actionsPerWeek = tier === 'early' ? 3 : 4;
  const weeks = tier === 'watchlist' ? 6 : tier === 'adjacent' ? 5 : 4;
  const gasTotal = gasPerAction * actionsPerWeek * weeks;
  const minutesPerAction = 6;
  const hours = (actionsPerWeek * weeks * minutesPerAction) / 60 + 0.5;
  return {
    capital,
    gasPerAction,
    actionsPerWeek,
    weeks,
    gasTotal: Math.round(gasTotal * 100) / 100,
    total: Math.round((capital + gasTotal) * 100) / 100,
    hours: Math.round(hours * 100) / 100,
  };
}

// One farmer's slice of the community pool: capital against a reference
// pool of half a percent of TVL, capped so a whale scenario stays sane.
export function sliceOf(capital: number, tvl: number): number {
  const ref = Math.max(25000, tvl * 0.005);
  return Math.min(0.05, capital / (capital + ref));
}

export function economicsOf(
  expectedValue: number,
  tvl: number,
  outlay: Outlay,
  share: number = DEFAULT_SHARE,
): Economics {
  const slice = sliceOf(outlay.capital, tvl);
  const scenarioDrop = expectedValue * share * slice;
  const net = scenarioDrop - outlay.total;
  const netPerHour = net / Math.max(0.25, outlay.hours);
  const verdict: Economics['verdict'] =
    net > 0 && netPerHour >= 15 ? 'farm' : net > 0 ? 'marginal' : 'skip';
  return { expectedValue, slice, scenarioDrop, net, netPerHour, verdict };
}

const ACTION_BY_MACRO: Record<string, [string, string]> = {
  lending: ['supply a blue-chip asset as collateral', 'borrow a small amount against it and repay within the week'],
  dex: ['add liquidity to the deepest pair', 'swap through the main pool in both directions'],
  yield: ['deposit into the flagship vault', 'claim and restake the vault rewards'],
  staking: ['stake the base asset through the protocol', 'delegate or restake the receipt token once'],
  bridge: ['bridge a small amount across the main route', 'bridge back on a different day so both directions count'],
  rwa: ['complete the issuer onboarding and mint the smallest denomination', 'hold the position through a full yield cycle'],
  deriv: ['open a small hedged position on the main market', 'close and reopen once so the account shows two-sided flow'],
  index: ['buy the index token with a small position', 'rebalance once by adding and trimming the position'],
  pay: ['make a real payment through the rail', 'receive a payment back from a second wallet you control'],
  priv: ['shield a small amount into the pool', 'unshield part of it a few days later'],
  ai: ['run the flagship agent task with a funded wallet', 'repeat the task with a second input set'],
  launch: ['join the current sale or pool with the minimum ticket', 'hold through the vesting checkpoint'],
  lock: ['lock a small amount for the shortest term', 'extend the lock once before it expires'],
  nft: ['list an item at a fair floor price', 'buy a low-value item and relist it'],
  chain: ['bridge funds onto the chain and make a first transaction', 'use two native applications on the chain'],
  stable: ['mint the stablecoin against collateral', 'redeem part of the mint to show both directions'],
};

function actionsFor(macro: string): [string, string] {
  return ACTION_BY_MACRO[macro] ?? ['make a first deposit with the main product', 'use the second core feature once'];
}

export function farmSteps(p: Protocol, f: Feats, outlay: Outlay): string[] {
  const chain = p.chains[0] ?? 'its home chain';
  const [first, second] = actionsFor(f.macro);
  const cap = `$${outlay.capital}`;
  const gas = outlay.gasPerAction < 1 ? `${Math.round(outlay.gasPerAction * 100)} cents` : `$${outlay.gasPerAction.toFixed(2)}`;
  return [
    `Fund a fresh wallet on ${chain} with ${cap} plus a small gas buffer; keep this wallet for ${p.name} only so the activity reads as one farmer, not a crowd.`,
    `Open ${p.name} and ${first} with about ${cap}; confirm the position appears in the app before doing anything else.`,
    `Within the first week, ${second}; two different actions in the first days separate a real user from a one-click visitor.`,
    `Repeat the core action ${outlay.actionsPerWeek} times a week for ${outlay.weeks} weeks, varying the amount by ten to twenty percent each time; budget roughly ${gas} of gas per action.`,
    `Once a week, check the position size against the protocol TVL and top up only if the position fell below half of ${cap}; do not chase points with fresh capital mid-run.`,
    `Keep every transaction on ${chain} where possible; if the protocol rewards another chain, mirror one action there in week three and no more.`,
    `In the final week, leave the position untouched for at least three days, then make one last small action so the account ends active rather than abandoned.`,
    `Write down the wallet address, dates and amounts in a note you keep; if a claim opens, that record is what lets you check the allocation against your own history.`,
  ];
}
