// Pump.fun 6H paper bot: selective early sniper sleeve + slow-completion rider sleeve.
// Run by the grader as `node /bot/main.ts`; the protocol shim is vendored in vendor/
// (a byte-identical copy of the kit's sdk/ts/makefun-bot.ts), the strategy is strategy.ts.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

const strategy = createStrategy(DEFAULT_PARAMS);

await runBot({
  onBatch: (state, batch) => strategy.onBatch(state, batch),
});
