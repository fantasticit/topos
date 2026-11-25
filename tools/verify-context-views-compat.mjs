/** 真实旧构建与当前构建顺序交替，验证通用视图不会隔断原会话。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
const { values } = parseArgs({ options: { 'legacy-root': { type: 'string' } } });
assert(values['legacy-root']);
const legacyRoot = path.resolve(values['legacy-root']);
const legacyCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: legacyRoot,
  encoding: 'utf8',
}).trim();
assert(['76b54dbee', '4282a6dcd'].some((id) => legacyCommit.startsWith(id)));
execFileSync('git', ['diff', '--exit-code', 'HEAD', '--', 'packages/topos-core/src'], {
  cwd: legacyRoot,
});
const old = await import(pathToFileURL(path.join(legacyRoot, 'packages/topos-core/dist/index.js')));
const api = await import('../packages/topos-core/dist/index.js');
const view = await import('../packages/topos-core/dist/extension/index.js');
assert.equal(api.PROTOCOL_MAJOR_VERSION, old.PROTOCOL_MAJOR_VERSION);
assert.equal(api.SESSIONS_DIRNAME, old.SESSIONS_DIRNAME);
const home = await mkdtemp(path.join(tmpdir(), 'topos-view-compat-'));
const original = `${'前文资料'.repeat(6000)}必须保留中段数值317.45${'尾文资料'.repeat(6000)}`;
const reports = [];
const estimate = (messages) => view.estimateContextTokens(messages).estimatedTokens;
async function withVersion(runtimeApi, work) {
  const runtime = runtimeApi.createProcessContext({ home, homedir: home, env: {} });
  try {
    const workspace = await runtimeApi.openWorkspaceContext(runtime, {
      userId: 'compat',
      workspaceId: 'workspace',
      builtinPrompts: false,
    });
    const session = runtimeApi.openSessionContext(workspace, { sessionId: 'existing' });
    try {
      await work({ runtime, workspace, log: session.log });
    } finally {
      session.dispose();
    }
  } finally {
    runtime.dispose();
  }
}
const assemble = (runtimeApi, log) => runtimeApi.createModelRequestAssembler({ log }).assemble();
try {
  await withVersion(old, async ({ log }) => {
    await log.append([
      { type: 'user.message', text: original },
      { type: 'assistant.message', text: '旧交互结束' },
      { type: 'user.message', text: '后续纠正：数值改为319.45。' },
      { type: 'assistant.message', text: '已记录纠正' },
    ]);
  });
  await withVersion(api, async ({ log, runtime, workspace }) => {
    assert(
      (await api.listSessionEntries(workspace)).some((entry) => entry.sessionId === 'existing'),
    );
    await log.append([{ type: 'user.message', text: '升级首轮继续' }]);
    const result = await view.foldHistoricalUsers({
      log,
      blobs: runtime.blobs,
      budget: 3000,
      estimate,
    });
    assert.equal(result.committed, 1);
    const projected = await assemble(api, log);
    assert(!JSON.stringify(projected.messages).includes(original));
    assert(JSON.stringify(projected.messages).includes('319.45'));
    const edit = (await log.records()).at(-1).value.edits[0];
    assert.equal(new TextDecoder().decode(await runtime.blobs.get(edit.archive.locator)), original);
    const fork = await api.forkSession({ source: log, sessionId: 'new-fork' });
    await assemble(api, fork);
    reports.push({ step: '升级可见、严格请求、完整回读及新端派生', committed: result.committed });
  });
  await withVersion(old, async ({ log }) => {
    assert(JSON.stringify((await assemble(old, log)).messages).includes(original));
    await log.append([{ type: 'assistant.message', text: '旧端继续完成' }]);
    const fork = await old.forkSession({ source: log, sessionId: 'old-fork' });
    await assemble(old, fork);
    reports.push({ step: '旧端忽略视图、继续追加及派生' });
  });
  await withVersion(api, async ({ log, workspace }) => {
    const request = await assemble(api, log);
    assert(!JSON.stringify(request.messages).includes(original));
    assert(JSON.stringify(request.messages).includes('旧端继续完成'));
    const child = api.openSessionContext(workspace, { sessionId: 'old-fork' });
    try {
      assert(JSON.stringify((await assemble(api, child.log)).messages).includes(original));
    } finally {
      child.dispose();
    }
    reports.push({ step: '新端重启采用视图，未重绑旧派生安全回退原文' });
  });
  await withVersion(old, async ({ log }) => {
    await log.append([
      {
        type: 'extension',
        extType: 'fixture.legacy-summary',
        payload: {},
        modelProjection: {
          version: 1,
          kind: 'operation',
          operation: {
            kind: 'replace',
            role: 'user',
            replacesThroughSeq: 2,
            content: [{ kind: 'text', text: '旧端新摘要边界' }],
          },
        },
      },
    ]);
  });
  await withVersion(api, async ({ log }) => {
    const history = await assemble(api, log);
    assert(JSON.stringify(history.messages).includes('319.45'));
    assert(JSON.stringify(history.messages).includes('旧端新摘要边界'));
    reports.push({ step: '旧替换屏障与完整尾部仍成立' });
  });
  console.log(
    JSON.stringify(
      {
        legacyCommit,
        major: api.PROTOCOL_MAJOR_VERSION,
        minor: api.PROTOCOL_MINOR_VERSION,
        sessionsDir: api.SESSIONS_DIRNAME,
        reports,
      },
      null,
      2,
    ),
  );
} finally {
  await rm(home, { recursive: true, force: true });
}
