# Pump.fun 6H Paper Bot

[![Pump.fun 6H Paper Bot Sprint](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![Rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/vedreal/pump-fun-paper-bot-01/rank.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![Reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/vedreal/pump-fun-paper-bot-01/reward.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A deterministic paper-trading bot for the [Pump.fun 6H Paper Bot Sprint](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) on make.fun. It trades 10 SOL of paper money on a 6-hour replay of pump.fun bonding-curve data, scored by Net PnL. Paper money only, no real funds.

## Strategy

Two sleeves, both fee-aware and sized small so losers cost little and the rare runner pays:

- **Sniper sleeve.** Buys quiet early launches 5-8 slots after creation: a few distinct non-creator buyers, a modest creator buy, no creator sell, real SOL already present. 0.05 SOL per coin, take-profit +15%, stop-loss -20%, out after 30 slots at most. The dev window shows almost every explosive move happens inside the create slot itself, before any buy can fill, so this sleeve is built to lose the least, not to chase.
- **Rider sleeve (disabled by default).** Holds coins whose real SOL keeps climbing toward the 85 SOL completion line, with a wide trailing stop. Every rider setting lost money on the dev window, so `riderMaxOpen` is 0; the code stays as a researched option.
- **Guardrail probes.** When fills or coins lag the pace needed for the 20-coin / 200-fill guardrails, the bot opens tiny 0.01 SOL round trips on liquid coins.

Risk limits: at most 5 open positions, every order capped at 1% of the curve's real SOL reserve, no shorts, no leverage. Fully deterministic: no clock, no randomness, no network.

## Layout

- `main.ts` - entrypoint, run by the grader as `node /bot/main.ts`
- `strategy.ts` - the strategy (both sleeves, exits, probes)
- `vendor/makefun-bot.ts` - the kit's agent-fun/replay/v2 protocol shim, vendored unchanged

## Local results (kit dev window)

See `BENCHMARKS.md` for the numbers measured with the kit's own replay simulator.

## License

MIT
