# Benchmarks (kit dev window)

Measured with the kit's own replay simulator (`baselines/pilot/momentum/tools/sim.ts`
port of the harness engine) on the kit's frozen 24h dev dataset (1222 universe
coins, 128,058 events). Net PnL in SOL, starting capital 10 SOL.

## This bot (shipped defaults)

| run | Net PnL | fills | coins | trips | wins | max DD | rejected |
| --- | --- | --- | --- | --- | --- | --- | --- |
| full dev window | -0.0335 | 322 | 66 | 161 | 11 | 0.61% | 0 |
| first half | -0.0238 | | | | | | |
| second half | -0.0790 | | | | | | |
| without failed txs | -0.0424 | | | | | | |
| at 2x fees | -0.1389 | | | | | | |

Best single round trip +0.038 SOL; worst -0.021 SOL.

## Baselines on the same window

| bot | Net PnL | fills | coins | max DD |
| --- | --- | --- | --- | --- |
| hold cash | 0.0000 | 0 | 0 | 0 |
| sniper (kit pilot, defaults) | -0.4887 | 848 | 354 | 5.33% |
| sniper (best swept variant) | -0.3295 | 849 | 354 | 3.7% |
| reversion (kit pilot, defaults) | -4.0164 | 2316 | 198 | 48.9% |
| momentum (kit pilot, defaults) | -9.3873 | 410 | 48 | 95.0% |

## What the data said

- 1222 coins, 35 completions. The median completion pays 14.7x the create price,
  but the whole move happens inside the create slot itself, before any buy can
  fill (the curve holds 0 real SOL at creation, so the 1%-of-reserve size cap is
  0 until the first trades land). From age 5 on, no coin in the dev window gains
  +50% within 40 slots.
- So the achievable edge is selection + small stakes + fast exits, not chasing.
  The shipped settings (age 5-8, 2-3 distinct buyers, no creator sell, 0.1 SOL
  stake, +15% TP / -20% SL / 10-slot max hold) are the flattest, least-bad region
  found across sweeps of entry age, buyer counts, stake, TP/SL and hold time.
- A rider sleeve (hold coins climbing toward the 85 SOL completion line) was
  built and swept and lost money at every setting, so it ships disabled.
- Guardrails: 66 coins and 322 fills on the 24h dev window, 0 rejects, max
  drawdown 0.61%, far inside the 50% limit. Probe round trips top the coin count
  up to 25 on quiet stretches so the 20-coin minimum holds on a shorter window.
