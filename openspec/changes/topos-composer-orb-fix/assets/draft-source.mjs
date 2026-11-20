import { createRequire } from 'node:module';
const require = createRequire(
  new URL('../../../../packages/topos-ui/package.json', import.meta.url),
);
const { resolvePreset, MODE_FRAMES } = require('thinking-orbs/engine');
const rows = [];
for (const state of ['working', 'solving', 'composing', 'breathing']) {
  const frames = [];
  for (const t of [0, 0.5, 1]) {
    const p = resolvePreset(state, 64);
    frames.push(MODE_FRAMES[p.mode](64, t * p.speed, p.opts));
  }
  rows.push({ state, frames });
}
process.stdout.write(`${JSON.stringify(rows)}\n`);
