import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { context, sanitizer, fixture, releaseOnOutput } from './common.mjs';

const here = dirname(fileURLToPath(import.meta.url));
for (const file of readdirSync(here).filter((name) => name.endsWith('.mjs'))) {
  assert.equal(spawnSync(process.execPath, ['--check', join(here, file)]).status, 0);
}
const clean = sanitizer();
const sample = clean({
  accountId: 123456789,
  username: 'PRIVATE_USER',
  email: 'PRIVATE_MAIL',
  threadId: 'PRIVATE_THREAD',
  child: { SECRET_MAP_KEY: 'PRIVATE_VALUE' },
  delta: 'PROBE_FIRST PRIVATE_USER',
  sha256: 'a'.repeat(64),
});
const json = JSON.stringify(sample);
assert.equal(/PRIVATE_|123456789|SECRET_MAP_KEY/.test(json), false);
assert.equal(sample.delta.firstMarker, true);
assert.equal(sample.sha256, 'a'.repeat(64));
assert.equal(clean({ threadId: 'PRIVATE_THREAD' }).threadId, sample.threadId);

// 此录制仅是隔离辅助程序自检，绝不是任何真实 CLI 协议证据。
const c = context('offline-self-check');
let output = '';
try {
  c.log('synthetic-self-check');
  const helper = fixture(c);
  const child = c.launch(process.execPath, [helper]);
  child.stdout.on('data', (b) => {
    output += b.toString();
    releaseOnOutput(c, output, 'fixture-stdout');
  });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0);
  assert.equal(releaseOnOutput(c, 'PROBE_FIRST', 'late-result'), false);
  assert.equal(output.includes('PROBE_SECOND'), true);
  assert.equal(existsSync(join(c.cwd, 'finished')), true);
} finally {
  await c.close();
}
assert.equal(existsSync(c.root), false);
const records = readFileSync(c.target, 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
assert.equal(
  records.some((r) => r.event === 'first-before-exit'),
  true,
);
assert.equal(records.at(-1).data.workspaceRemoved, true);
process.stdout.write('离线自检通过：语法、脱敏、关联、首段握手与临时目录清理；未运行真实 CLI。\n');
