import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { context } from './common.mjs';
import { expectedAbort, assertRealtime, activeTurn } from './outcomes.mjs';
import { publicImportEntry } from './public-entry.mjs';

const c = context('offline-regressions');
try {
  c.log('sdk-event', { event: { type: 'text_delta' }, ms: -1 });
  const row = JSON.parse(readFileSync(c.target, 'utf8').trim());
  assert.equal(row.event, 'sdk-event');
  assert.equal(row.data.event.type, 'text_delta');
  assert.ok(row.ms >= 0);
} finally {
  await c.close();
}

const commonUrl = new URL('./common.mjs', import.meta.url).href;
const failed = spawnSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `import { run } from ${JSON.stringify(commonUrl)}; await run('offline-error-line', async () => { throw Object.assign(new Error('PRIVATE_USER PRIVATE_MAIL PRIVATE_PATH PRIVATE_ACCOUNT'), { code: 'ERR_MODULE_NOT_FOUND' }); });`,
  ],
  { encoding: 'utf8' },
);
assert.equal(failed.status, 1);
assert.equal(failed.stdout.trim().split('\n').length, 1);
assert.ok(failed.stdout.includes('缺少依赖或已构建的公开入口'));
assert.equal(/PRIVATE_|\/Users\//.test(failed.stdout), false);

const controller = new AbortController();
const abort = new Error('Claude Code process aborted by user');
assert.equal(expectedAbort(abort, { requested: true, controller }), false);
controller.abort();
assert.equal(expectedAbort(abort, { requested: false, controller }), false);
assert.equal(expectedAbort(new Error('真实启动失败'), { requested: true, controller }), false);
assert.equal(expectedAbort(abort, { requested: true, controller }), true);
const events = [{ result: { turn: { id: 'turn-a' } } }];
assert.equal(activeTurn(events, 'thread-a', 'turn-a'), false);
events.push({ method: 'turn/started', params: { threadId: 'thread-a', turn: { id: 'turn-a' } } });
assert.equal(activeTurn(events, 'thread-a', 'turn-a'), true);
assert.equal(activeTurn(events, 'thread-b', 'turn-a'), false);
events.push({ method: 'turn/completed', params: { threadId: 'thread-a', turn: { id: 'turn-a' } } });
assert.equal(activeTurn(events, 'thread-a', 'turn-a'), false);

const fixture = context('offline-regression-fixtures');
try {
  writeFileSync(
    join(fixture.cwd, 'package.json'),
    JSON.stringify({ exports: { './node': { import: './public.mjs' } } }),
  );
  assert.throws(() => publicImportEntry(join(fixture.cwd, 'package.json'), './node'), {
    code: 'PROBE_BUILD_REQUIRED',
  });
  writeFileSync(join(fixture.cwd, 'public.mjs'), 'export const probe = true;');
  assert.equal(
    publicImportEntry(join(fixture.cwd, 'package.json'), './node'),
    join(fixture.cwd, 'public.mjs'),
  );
  assert.throws(() => assertRealtime(fixture), /辅助程序未启动/);
  writeFileSync(join(fixture.cwd, 'started'), '1');
  writeFileSync(join(fixture.cwd, 'exited'), '1');
  assert.throws(() => assertRealtime(fixture), /未观察到命令退出前/);
} finally {
  await fixture.close();
}
process.stdout.write(
  '回归通过：录制信封、失败单行脱敏、预期取消、活跃回合、import 条件与实时判据。\n',
);
