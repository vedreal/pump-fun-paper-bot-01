// Pump.fun 6H paper bot: selective early sniper sleeve + slow-completion rider sleeve.
//
// Idea, from measuring the kit's dev window (1222 coins, 35 completions):
//  - Almost every explosive move happens inside the create slot itself, before any
//    buy can fill (the curve holds 0 real SOL at creation, so the 1%-of-reserve cap
//    is 0 until the first trades land). Chasing the move after it printed loses to
//    drift and fees: from age 5 on, no coin in the dev window gains +50% in 40 slots.
//  - The only durable edge is selection + small stakes + fast exits: coins with a
//    few distinct early buyers, a modest creator buy, no creator sell, and real SOL
//    already present lose the least. The sniper sleeve trades that, 0.05 SOL a coin.
//  - The only fat tail left is the slow completer: a coin whose real SOL keeps
//    climbing toward the 85 SOL completion line pays several x if it gets there.
//    The rider sleeve holds a couple of those with a wide trailing stop and lets
//    the harness close them at completion. Most riders die small; one pays.
//    It is DISABLED by default (riderMaxOpen 0): on the dev window every rider
//    setting lost money (-0.016 SOL drag, no new best trip), so it ships as
//    researched-but-off code, not as live risk.
//  - Guardrail probes keep the run above 20 coins / 200 fills when the sleeves
//    go quiet: tiny 0.01 SOL round trips on liquid coins.
//
// Deterministic by construction: no clock, no randomness, iteration only over
// insertion-ordered maps fed by the batch stream.

import { BPS, type BotState, type Batch, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Sniper sleeve: entry window in slots since the CreateEvent. */
  snipeMinAge: number;
  snipeMaxAge: number;
  /** Sniper sleeve: distinct non-creator buyers seen before entry. */
  snipeMinBuyers: number;
  snipeMaxBuyers: number;
  /** Sniper sleeve: real SOL reserve window at decision time. */
  snipeMinRqSol: number;
  snipeMaxRqSol: number;
  /** Sniper sleeve: creator's own buy in the create slot, at most (SOL). */
  snipeMaxDevBuySol: number;
  /** Sniper sleeve: skip the coin when the creator sold before entry. */
  snipeSkipDevSold: boolean;
  /** Sniper sleeve: SOL per coin, take-profit and stop-loss (bps over/under cost). */
  snipeStakeSol: number;
  snipeTpBps: number;
  snipeSlBps: number;
  /** Sniper sleeve: exit after this many slots held. */
  snipeMaxHold: number;
  /** Rider sleeve: real SOL reserve window at decision time. */
  riderMinRqSol: number;
  riderMaxRqSol: number;
  /** Rider sleeve: latest age (slots) at which a first rider buy may be decided. */
  riderMaxAge: number;
  /** Rider sleeve: SOL per coin. */
  riderStakeSol: number;
  /** Rider sleeve: trailing stop arms at this gain (bps), exits on this fall from the peak (bps). */
  riderTrailArmBps: number;
  riderTrailBps: number;
  /** Rider sleeve: hard stop-loss (bps under cost) and max hold (slots). */
  riderSlBps: number;
  riderMaxHold: number;
  /** Rider sleeve: exit when no trade hit the coin for this many slots. */
  riderStaleSlots: number;
  /** Most rider positions open at once (the rest of the 5 slots is for snipes). */
  riderMaxOpen: number;
  /** Guardrail pacing: target coins / fills over paceSecs of block time. */
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
}

export const DEFAULT_PARAMS: Params = {
  snipeMinAge: 5,
  snipeMaxAge: 8,
  snipeMinBuyers: 2,
  snipeMaxBuyers: 3,
  snipeMinRqSol: 0.3,
  snipeMaxRqSol: 30,
  snipeMaxDevBuySol: 2.5,
  snipeSkipDevSold: true,
  snipeStakeSol: 0.1,
  snipeTpBps: 1500,
  snipeSlBps: 2000,
  snipeMaxHold: 10,
  riderMinRqSol: 40,
  riderMaxRqSol: 60,
  riderMaxAge: 240,
  riderStakeSol: 0.02,
  riderTrailArmBps: 2000,
  riderTrailBps: 1500,
  riderSlBps: 2500,
  riderMaxHold: 1200,
  riderStaleSlots: 120,
  riderMaxOpen: 0,
  targetCoins: 25,
  targetFills: 240,
  paceSecs: 14400,
  probeSol: 0.01,
  maxProbes: 1,
};

const LAMPORTS = 1_000_000_000;
const CURVE_FEE_BPS = 125;

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: number;
  user: Pubkey;
}

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  vq0: bigint;
  vt0: bigint;
  devBuySol: number;
  devSold: boolean;
  buyers: Set<Pubkey>;
  boughtSol: number;
  soldSol: number;
  bigSellBps: number;
  lastTradeSlot: number;
  recent: Tick[];
  done: boolean;
  complete: boolean;
}

type Sleeve = 'snipe' | 'rider';

interface Held {
  sleeve: Sleeve;
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
}

function sellValueLamports(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * BigInt(CURVE_FEE_BPS) + BigInt(BPS) - 1n) / BigInt(BPS);
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const selling = new Set<Pubkey>();
  const probes = new Map<Pubkey, boolean>();
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const coinOf = (mint: Pubkey, slot: number): Coin => {
    let c = coins.get(mint);
    if (c === undefined) {
      c = {
        mint,
        createSlot: slot,
        creator: '',
        vq0: 0n,
        vt0: 1n,
        devBuySol: 0,
        devSold: false,
        buyers: new Set(),
        boughtSol: 0,
        soldSol: 0,
        bigSellBps: 0,
        lastTradeSlot: slot,
        recent: [],
        done: false,
        complete: false,
      };
      coins.set(mint, c);
    }
    return c;
  };

  const flow = (c: Coin, now: number, window: number): number => {
    let net = 0;
    for (let i = c.recent.length - 1; i >= 0; i--) {
      const t = c.recent[i]!;
      if (t.slot <= now - window) break;
      net += t.isBuy ? t.sol : -t.sol;
    }
    return net;
  };

  const hasPending = (state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean => {
    for (const po of state.pending.values()) {
      if (po.order.mint === mint && po.order.side === side) return true;
    }
    return false;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (e.block_time > lastTime!) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const c = coinOf(e.mint, e.slot);
          c.createSlot = e.slot;
          c.creator = e.creator;
          c.vq0 = BigInt(e.virtual_quote_reserves);
          c.vt0 = BigInt(e.virtual_token_reserves);
          c.lastTradeSlot = e.slot;
        } else if (e.event === 'TradeEvent') {
          const c = coinOf(e.mint, e.slot);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const isDev = e.user === c.creator;
          c.lastTradeSlot = e.slot;
          c.recent.push({ slot: e.slot, isBuy: e.is_buy, sol, user: e.user });
          if (e.is_buy) {
            c.boughtSol += sol;
            if (isDev && e.slot === c.createSlot) c.devBuySol += sol;
            else if (!isDev) c.buyers.add(e.user);
          } else {
            c.soldSol += sol;
            if (isDev) c.devSold = true;
            const rqBefore = Number(e.real_quote_reserves) / LAMPORTS + sol;
            if (rqBefore > 0) {
              const bps = Math.floor((sol / rqBefore) * 10000);
              if (bps > c.bigSellBps) c.bigSellBps = bps;
            }
          }
          if (c.recent.length > 400) c.recent.splice(0, c.recent.length - 400);
        } else {
          const c = coinOf(e.mint, e.slot);
          c.complete = true;
          c.done = true;
        }
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) {
        marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });
      }

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          continue;
        }
        if (f.status === 'filled') {
          myFills++;
          myCoins.add(f.mint);
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined && !probes.has(f.mint)) {
          held.set(f.mint, { sleeve: 'snipe', openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n });
        }
      }
      for (const mint of [...selling]) if (!hasPending(state, mint, 'sell')) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPending(state, mint, 'buy')) held.delete(mint);
      }

      // Exits first.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint) || probes.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { sleeve: 'snipe', openedSlot: now, txPaid: tx, best: 0n };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValueLamports(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        let exit = false;
        if (basis > 0n) {
          if (h.sleeve === 'snipe') {
            if (value * BigInt(BPS) >= basis * (BigInt(BPS) + BigInt(p.snipeTpBps))) exit = true;
            if (value * BigInt(BPS) <= basis * (BigInt(BPS) - BigInt(p.snipeSlBps))) exit = true;
          } else {
            if (value * BigInt(BPS) <= basis * (BigInt(BPS) - BigInt(p.riderSlBps))) exit = true;
            if (
              h.best * BigInt(BPS) >= basis * (BigInt(BPS) + BigInt(p.riderTrailArmBps)) &&
              value * BigInt(BPS) <= h.best * (BigInt(BPS) - BigInt(p.riderTrailBps))
            ) {
              exit = true;
            }
          }
        }
        if (now - h.openedSlot >= (h.sleeve === 'snipe' ? p.snipeMaxHold : p.riderMaxHold)) exit = true;
        if (c !== undefined) {
          if (c.devSold) exit = true;
          if (h.sleeve === 'rider' && now - c.lastTradeSlot >= p.riderStaleSlots) exit = true;
        }
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        if (c !== undefined) c.done = true;
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, sellingProbe] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!hasPending(state, mint, 'buy')) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || hasPending(state, mint, 'sell')) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!sellingProbe) probes.set(mint, true);
      }

      // Entries.
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      let open = state.committedPositionCount();
      let riders = 0;
      for (const h of held.values()) if (h.sleeve === 'rider') riders++;
      const minProbeRq = Math.floor(((p.probeSol * 10000) / state.hello.caps.max_order_bps_of_real_reserve) * LAMPORTS);

      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.done || c.complete) continue;
        if (held.has(c.mint) || probes.has(c.mint)) continue;
        if (hasPending(state, c.mint, 'buy')) continue;
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        const age = now - c.createSlot;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        const isRider = held.get(c.mint)?.sleeve === 'rider';

        // Rider sleeve: a coin still climbing toward completion, entered late.
        if (!isRider && riders < p.riderMaxOpen && open < state.hello.caps.max_open_positions) {
          const riderOk =
            age >= 3 &&
            age <= p.riderMaxAge &&
            rqSol >= p.riderMinRqSol &&
            rqSol <= p.riderMaxRqSol &&
            !c.devSold &&
            now - c.lastTradeSlot <= 20 &&
            flow(c, now, 20) >= 0;
          if (riderOk) {
            const maxBuy = state.maxBuyLamports(c.mint);
            const want = BigInt(Math.floor(p.riderStakeSol * LAMPORTS));
            const amount = want < maxBuy ? want : maxBuy;
            if (amount >= BigInt(Math.floor(0.01 * LAMPORTS)) && free >= amount + tx) {
              orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: 10_000 });
              free -= amount + tx;
              held.set(c.mint, { sleeve: 'rider', openedSlot: now, txPaid: 0n, best: 0n });
              riders++;
              open++;
              continue;
            }
          }
        }

        // Sniper sleeve: a quiet early launch with a few real buyers.
        if (open >= state.hello.caps.max_open_positions) continue;
        if (age < p.snipeMinAge || age > p.snipeMaxAge) continue;
        if (c.devSold && p.snipeSkipDevSold) {
          c.done = true;
          continue;
        }
        if (rqSol < p.snipeMinRqSol || rqSol > p.snipeMaxRqSol) continue;
        if (c.devBuySol > p.snipeMaxDevBuySol) continue;
        if (c.buyers.size < p.snipeMinBuyers || c.buyers.size > p.snipeMaxBuyers) continue;
        if (c.boughtSol > 0 && c.soldSol > c.boughtSol) continue;
        if (c.bigSellBps > 3000) continue;
        const maxBuy = state.maxBuyLamports(c.mint);
        const want = BigInt(Math.floor(p.snipeStakeSol * LAMPORTS));
        const amount = want < maxBuy ? want : maxBuy;
        if (amount < BigInt(Math.floor(0.01 * LAMPORTS))) continue;
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: 10_000 });
        free -= amount + tx;
        held.set(c.mint, { sleeve: 'snipe', openedSlot: now, txPaid: 0n, best: 0n });
        open++;
      }

      // Guardrail pacing: open a probe when fills or coins lag the pace.
      if (probes.size < p.maxProbes && open < state.hello.caps.max_open_positions && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          for (const c of coins.values()) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(c.mint) || probes.has(c.mint)) continue;
            if (hasPending(state, c.mint, 'buy') || state.positions.has(c.mint)) continue;
            if (needCoins && !needFills && myCoins.has(c.mint)) continue;
            const curve = state.curves.get(c.mint);
            if (curve === undefined || curve.complete) continue;
            if (curve.real_quote_reserves < BigInt(Math.floor(minProbeRq * 1.5))) continue;
            if (free < BigInt(Math.floor(p.probeSol * LAMPORTS)) + 2n * tx) break;
            orders.push({
              side: 'buy',
              mint: c.mint,
              quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)),
              max_slippage_bps: 10_000,
            });
            probes.set(c.mint, false);
            free -= BigInt(Math.floor(p.probeSol * LAMPORTS)) + tx;
          }
        }
      }
      return orders;
    },
  };
}
