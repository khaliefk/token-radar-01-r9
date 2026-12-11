// Leave-one-out predictions of radar-8, the previous entry in this
// series, copied from its published board data. They exist here for one
// reason: the paired bootstrap on the Model tab compares this model
// against the last one on the same 128 priced tokens, resample by
// resample, instead of comparing two headline numbers.

const SLUGS =
  'aave-v2,across,acryptos,ankr,anvil,api3,aquarius-stellar,astar-dapps-staking,aura,b2-buzz,babylon-protocol,backpack,badger-dao,beefy,belt-finance,benqi-lending,biconomy.com,bifi,bitkan,bitkub,bitway-earn,blur-bids,brickken,cap,cbridge,chutes,concentrator,concrete,convex-finance,cronos-zkevm-bridge,dolomite,eigencloud,ekubo,enzyme-finance,equilibria,evaa-protocol,exactly,fables,falcon-finance,flokifi-locker,flying-tulip-lend,frankencoin,fuel-bridge,fx-protocol,gains-network,gate,gearbox,gravity-bridge,grove-finance,harmonix-finance,harvest-finance,hegic,hipo,huma,hydration-dex,hyperlane,index-coop,infrared-finance,inverse-finance-firm,kaio,kava-lend,kinetic,kyros,lido,liqwid,looped-hype,mansory,manta-pacific,mantle-bridge,merlins-seal,merlinswap,metalx-lending,meth-protocol,mexc,morpheusai,nexo,obol,okx,osmosis-dex,pinksale,polygon-bridge,portal,pumpbtc,quickswap-dex,railgun,rain,re,renzo,reserve-protocol,reservoir-protocol,resolv-usr,resupply,rocket-pool,sdai,serum,solomon-usdv,solstice,ssv-network,stader,starknet-bridge,ston.fi,streamflow,stusdt,superfluid,sushiswap,swissborg,symbiosis,synapse-cross-chain-bridge,taiko-bridge,team-finance,tectonic,thorchain-dex,tornado-cash,treehouse-protocol,uranium.io,usd-ai,usual-usd0,veno-finance,veranta,waterneuron,wise-token,xdai-stake-bridge,xsy,yield-basis,yield-yak-aggregator,zama,zerobase-cedefi,zyfai';

const PREDS =
  '12140428,8074079,2943236,8483432,6188703,5430276,7790849,4655768,5420882,9503856,58482067,28010109,4274149,15677852,2417141,8362383,12088290,1985651,17621918,53986137,296548580,7355821,7570336,19803907,6127856,116171858,15286435,67327070,32417207,9457349,24535419,160641649,5708312,19472888,5277389,1846442,2348811,3671257,49433228,3888266,1259034944,12655513,5356218,21733206,2791668,205714525,8805948,3484369,577031,1537945,2809959,3209328,2356040,10420321,6147024,17268790,6862217,2724753,8836705,9438620,2147807,4647052,2801957,264930218,2188195,1796040,10960200,10470471,21452156,20789602,3419475,4433665,41606240,195972028,6362266,9019853,10354695,491233632,3699407,20207930,137334857,91572330,6090512,8320189,18776040,84518321,19338906,19588668,11135631,8054948,5817796,11131436,60268474,4722554,4898154,3669672,25841594,232145938,28619362,36325203,5480530,4558763,9967055,2752174,13672085,37212421,6295157,5038368,7459541,18750680,3445212,11608609,101176991,16918620,4039204,17600472,24368948,3764282,3507385,1713706,2928090,45733986,13391712,29036444,2472458,74669261,12955897,2307219';

export const R8_LOO: Map<string, number> = new Map(
  SLUGS.split(',').map((s, i) => [s, Number(PREDS.split(',')[i])] as [string, number]),
);

export const R8_METRICS = { spearman: 0.5924, kendall: 0.4181, medianMiss: 3.5973 };
