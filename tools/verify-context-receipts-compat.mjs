/** 使用独立旧检出的实际构建产物验证顺序交替写入；生产代码不内置旧 codec。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { 'legacy-root': { type: 'string' } } });
assert(values['legacy-root'], '必须指定已构建的独立旧检出 --legacy-root');
const currentRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const legacyRoot = path.resolve(values['legacy-root']);
assert.notEqual(legacyRoot, currentRoot);
const legacyCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: legacyRoot,
  encoding: 'utf8',
}).trim();
assert(
  ['4282a6dcd', '144276636', '76b54dbee'].some((ref) => legacyCommit.startsWith(ref)),
  '旧运行时必须固定为已登记的开发前或阶段一基线',
);
execFileSync('git', ['diff', '--exit-code', 'HEAD', '--', 'packages/topos-core/src'], {
  cwd: legacyRoot,
});
const load = (root) =>
  import(pathToFileURL(path.join(root, 'packages/topos-core/dist/index.js')).href);
const [old, current] = await Promise.all([load(legacyRoot), load(currentRoot)]);
assert.equal(current.PROTOCOL_MAJOR_VERSION, old.PROTOCOL_MAJOR_VERSION);
assert.equal(current.SESSIONS_DIRNAME, old.SESSIONS_DIRNAME);
const { replaceHistoricalToolOutputs } = await import(
  pathToFileURL(path.join(currentRoot, 'packages/topos-core/dist/extension/index.js')).href
);
const { appendPresentedAssistantMessage } = await import(
  pathToFileURL(
    path.join(legacyRoot, 'packages/topos-core/dist/loop/presentation-materialization.js'),
  ).href
);
const { createModelClient } = await import(
  pathToFileURL(path.join(currentRoot, 'packages/topos-core/dist/model/client.js')).href
);
const { runAgentLoop } = await import(
  pathToFileURL(path.join(currentRoot, 'packages/topos-core/dist/loop/run.js')).href
);
const home = await mkdtemp(path.join(tmpdir(), 'topos-context-cross-version-'));
const reports = [];
const body = '原始证据😀'.repeat(3000);
const pastes = [0, 1, 2].map((index) => `旧长正文${index}：${'中段原始约束'.repeat(2000)}`);

async function inVersion(api, action) {
  const runtime = api.createProcessContext({ home, homedir: home, env: {} });
  try {
    const workspace = await api.openWorkspaceContext(runtime, {
      userId: 'compat',
      workspaceId: 'workspace',
      builtinPrompts: false,
    });
    const session = api.openSessionContext(workspace, { sessionId: 'existing' });
    await action({ runtime, workspace, log: session.log });
  } finally {
    runtime.dispose();
  }
}

const toolBodies = (request) =>
  request.messages
    .flatMap((message) => message.content)
    .filter((block) => block.kind === 'tool_result')
    .map((block) => block.output);
const estimate = (messages) => Math.ceil(Buffer.byteLength(JSON.stringify(messages), 'utf8') / 3);
const assemble = (api, log) => api.createModelRequestAssembler({ log }).assemble();

try {
  await inVersion(old, async ({ log, workspace }) => {
    const pasted = old.openSessionContext(workspace, { sessionId: 'pastes' });
    try {
      await pasted.log.append(pastes.map((text) => ({ type: 'user.message', text })));
    } finally {
      pasted.dispose();
    }
    await log.append([{ type: 'user.message', text: '旧会话原始要求' }]);
    for (let index = 0; index < 3; index += 1) {
      const message = {
        type: 'assistant.message',
        toolCalls: [{ callId: `old-${index}`, name: 'read' }],
      };
      await appendPresentedAssistantMessage(
        {
          options: {
            log,
            tools: [
              {
                name: 'read',
                owner: '@fixture/reader',
                uiPresentation: { title: '读取资料', tone: 'blue', icon: 'file' },
              },
            ],
          },
        },
        message,
        message.toolCalls,
      );
      await log.append([
        { type: 'tool.result', callId: `old-${index}`, name: 'read', output: body },
      ]);
    }
    await log.append(
      Array.from({ length: 12 }, (_, index) => ({ type: 'user.message', text: `现场${index}` })),
    );
    reports.push({ step: '旧版本创建会话', tail: await log.lastSeq() });
  });
  await inVersion(current, async ({ log, workspace, runtime }) => {
    assert(
      (await current.listSessionEntries(workspace)).some((entry) => entry.sessionId === 'existing'),
    );
    assert.deepEqual(toolBodies(await assemble(current, log)), [body, body, body]);
    const replacement = await replaceHistoricalToolOutputs({
      log,
      blobs: runtime.blobs,
      budget: 2000,
      estimate,
    });
    assert.equal(replacement.committed, 3);
    const optimized = await assemble(current, log);
    assert(toolBodies(optimized).every((output) => output !== body));
    const fork = await current.forkSession({ source: log, sessionId: 'new-fork' });
    assert.deepEqual(toolBodies(await assemble(current, fork)), toolBodies(optimized));
    for (const { value } of await log.records()) {
      if (value.type !== 'session.tool-output-receipts') {
        continue;
      }
      for (const receipt of value.receipts) {
        assert.equal(new TextDecoder().decode(await runtime.blobs.get(receipt.locator)), body);
      }
    }
    reports.push({ step: '升级列出、严格请求、收据恢复、新版本派生', ...replacement });
  });
  await inVersion(old, async ({ log }) => {
    assert.deepEqual(toolBodies(await assemble(old, log)), [body, body, body]);
    const exported = JSON.parse(JSON.stringify(await log.records()));
    assert.deepEqual(exported, await log.records());
    const replay = old.replayEvents(await log.records());
    assert.equal(
      replay.filter(
        (event) =>
          event.type === '$unknown' && event.unknownType === 'topos.presentation.materialized',
      ).length,
      3,
    );
    assert.equal(replay.filter((event) => event.type === 'tool.finished').length, 3);
    assert(
      replay.some(
        (event) =>
          event.type === 'notice' && event.code === 'topos.replay.session.tool-output-receipts',
      ),
    );
    await log.append([{ type: 'user.message', text: '旧端继续写入' }]);
    await old.forkSession({ source: log, sessionId: 'old-fork' });
    await old.forkSession({ source: log, sessionId: log.sessionId, streamId: 'same-id-fork' });
    await log.append([
      { type: 'extension', extType: 'fixture.started', payload: { summaryWritten: false } },
      {
        type: 'extension',
        extType: 'fixture.summary',
        payload: {},
        modelProjection: {
          version: 1,
          kind: 'operation',
          operation: {
            kind: 'replace',
            role: 'user',
            replacesThroughSeq: 1,
            content: [{ kind: 'text', text: '已有旧摘要' }],
          },
        },
      },
    ]);
    reports.push({
      step: '旧端读取、严格续写、回放、派生、旧摘要已落盘',
      tail: await log.lastSeq(),
    });
  });
  await inVersion(current, async ({ log, runtime, workspace }) => {
    assert.deepEqual(toolBodies(await assemble(current, log)), [body, body, body]);
    await log.append([
      { type: 'extension', extType: 'fixture.abandoned', payload: { summaryWritten: true } },
    ]);
    assert.deepEqual(toolBodies(await assemble(current, log)), [body, body, body]);
    const oldFork = current.openSessionLog({ store: log.store, sessionId: 'old-fork' });
    assert.deepEqual(toolBodies(await assemble(current, oldFork)), [body, body, body]);
    const sameIdFork = current.openSessionLog({
      store: log.store,
      sessionId: log.sessionId,
      streamId: 'same-id-fork',
    });
    assert.deepEqual(toolBodies(await assemble(current, sameIdFork)), [body, body, body]);
    const newFork = current.openSessionLog({ store: log.store, sessionId: 'new-fork' });
    assert(toolBodies(await assemble(current, newFork)).every((output) => output !== body));
    const before = performance.now();
    const rebuilt = await replaceHistoricalToolOutputs({
      log,
      blobs: runtime.blobs,
      budget: 2000,
      estimate,
    });
    const rebuildMs = performance.now() - before;
    assert.equal(rebuilt.committed, 3);
    await log.append([{ type: 'user.message', text: '新端继续写入' }]);
    assert(toolBodies(await assemble(current, log)).every((output) => output !== body));
    assert.equal((await current.listSessionEntries(workspace)).length, 5);
    const pasted = current.openSessionContext(workspace, { sessionId: 'pastes' });
    try {
      const requests = [];
      const client = createModelClient({
        transport: {
          id: 'compat-pastes',
          async *stream(request) {
            requests.push(request);
            yield { type: 'message_start', messageId: 'pastes' };
            yield { type: 'text_delta', text: '继续处理' };
            yield { type: 'stop', reason: 'end_turn' };
            yield {
              type: 'usage',
              usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
            };
          },
        },
      });
      const result = await runAgentLoop({
        runId: 'pastes',
        log: pasted.log,
        model: client,
        modelName: 'compat',
        contextWindowTokens: 32768,
        input: [{ type: 'user.message', text: '继续长正文' }],
      });
      assert.equal(result.status, 'ok');
      const texts = requests[0].messages
        .flatMap((message) => message.content)
        .filter((block) => block.kind === 'text')
        .map((block) => block.text);
      for (const text of pastes) {
        assert(texts.includes(text));
      }
    } finally {
      pasted.dispose();
    }

    reports.push({
      step: '旧摘要屏障、孤儿结束、旧派生降级、再次优化续写',
      invalidatedOutsidePrefix: 3,
      rebuildMs,
      ...rebuilt,
    });
  });
  await inVersion(old, async ({ log }) => {
    await log.append([{ type: 'user.message', text: '第二次返回旧端' }]);
    assert.deepEqual(toolBodies(await assemble(old, log)), [body, body, body]);
  });
  await inVersion(current, async ({ log }) => {
    const request = await assemble(current, log);
    assert(toolBodies(request).every((output) => output !== body));
    assert(JSON.stringify(request.messages).includes('第二次返回旧端'));
    reports.push({ step: '再次升级后严格请求与尾部输入仍可用', tail: await log.lastSeq() });
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        legacyCommit,
        major: current.PROTOCOL_MAJOR_VERSION,
        minor: current.PROTOCOL_MINOR_VERSION,
        sessionsDir: current.SESSIONS_DIRNAME,
        reports,
      },
      null,
      2,
    )}\n`,
  );
} finally {
  await rm(home, { recursive: true, force: true });
}
