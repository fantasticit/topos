import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runCli, createInProcessConnector } from '@topos/cli';
// Cucumber 按场景绑定 this。
/* eslint-disable prefer-arrow-callback */
import assert from 'node:assert/strict';
import { Given, Then } from '@cucumber/cucumber';
import { openSessionContext, type TransportRequest } from '@topos/core';
import type { ToposHost } from '@topos/host';
import {
  tempRoot,
  openHost,
  prepareSession,
  workspaceId,
  sessionId,
  model,
} from '../support/host.ts';
const original = `${'旧资料'.repeat(10000)}精确中段：保留单位元及价格317.45。${'尾部资料'.repeat(10000)}`;
interface WorkingSetWorld {
  receiptRoot?: string;
  receiptHost?: ToposHost;
  receiptRequests?: TransportRequest[];
}
Given('旧会话包含多次已结束的长粘贴及后续纠正', async function (this: WorkingSetWorld) {
  this.receiptRoot = await tempRoot();
  const host = openHost(this.receiptRoot, model('reply').transport);
  this.receiptHost = host;
  await prepareSession(host);
  await host.upsertModel(
    {
      id: 'bdd',
      displayName: '验收模型',
      baseUrl: 'http://127.0.0.1:9',
      model: 'bdd',
      fillUsage: [],
      contextWindow: 32768,
    },
    'test-key',
  );
  const workspace = await host.workspaceOf(workspaceId);
  const session = openSessionContext(workspace, { sessionId });
  try {
    await session.log.append([
      { type: 'user.message', text: original },
      { type: 'assistant.message', text: '第一轮结束' },
      { type: 'user.message', text: '第二批资料'.repeat(20000) },
      { type: 'assistant.message', text: '第二轮结束' },
      { type: 'user.message', text: '后续纠正：价格改为319.45。' },
      { type: 'assistant.message', text: '已记录纠正' },
    ]);
  } finally {
    session.dispose();
  }
});
Then('旧长正文被机械折叠且中段原文和纠正仍可恢复', async function (this: WorkingSetWorld) {
  assert(this.receiptHost && this.receiptRequests);
  assert.equal(this.receiptRequests.length, 1);
  const messages = this.receiptRequests[0]!.messages;
  assert(!JSON.stringify(messages).includes(original));
  assert(JSON.stringify(messages).includes('319.45'));
  const workspace = await this.receiptHost.workspaceOf(workspaceId);
  const session = openSessionContext(workspace, { sessionId });
  try {
    const records = await session.log.records();
    const users = records
      .filter((record) => record.value.type === 'session.view-commit')
      .flatMap((record) => (record.value.type === 'session.view-commit' ? record.value.edits : []))
      .filter((edit) => edit.kind === 'user');
    assert.equal(users.length, 2);
    assert.equal(
      new TextDecoder().decode(await workspace.process.blobs.get(users[0]!.archive.locator)),
      original,
    );
    assert(
      records.some(
        (record) => record.value.type === 'user.message' && record.value.text === original,
      ),
    );
  } finally {
    session.dispose();
  }
});

Then('CLI 缺少恢复贡献时仍从原始记录继续', async function (this: WorkingSetWorld) {
  assert(this.receiptRoot && this.receiptHost);
  await this.receiptHost.dispose();
  const catalog = path.join(this.receiptRoot, 'empty-context-catalog');
  await mkdir(catalog);
  await writeFile(
    path.join(catalog, 'plugin-catalog.json'),
    JSON.stringify({ version: 1, profile: 'cli', entries: [] }),
  );
  const next = model('reply');
  const errors: string[] = [];
  const code = await runCli(
    ['run', '继续核对原文', '--session', sessionId, '--json'],
    { out: () => {}, err: (value) => errors.push(value) },
    {
      env: {
        TOPOS_HOME: this.receiptRoot,
        TOPOS_USER: 'local',
        TOPOS_WORKSPACE: workspaceId,
        TOPOS_PLUGIN_CATALOG_ROOT: catalog,
        TOPOS_MODEL_BASE_URL: 'http://127.0.0.1:9',
        TOPOS_MODEL_API_KEY: 'test-key',
        TOPOS_MODEL: 'bdd',
        TOPOS_MODEL_CONTEXT_WINDOW: '1048576',
      },
      homedir: this.receiptRoot,
      connect: createInProcessConnector({
        modelTransport: next.transport,
        homedir: this.receiptRoot,
      }),
    },
  );
  assert.equal(code, 0, errors.join('\n'));
  assert.equal(next.requests.length, 1);
  assert(JSON.stringify(next.requests[0]!.messages).includes(original));
  assert(JSON.stringify(next.requests[0]!.messages).includes('319.45'));
  const bare = openHost(this.receiptRoot, model('reply').transport);
  this.receiptHost = bare;
  bare.selectWorkspace(workspaceId);
  await bare.archiveSession(sessionId);
  assert.equal(
    (await bare.listSessions(workspaceId)).some((entry) => entry.sessionId === sessionId),
    false,
  );
  const workspace = await bare.workspaceOf(workspaceId);
  const archived = openSessionContext(workspace, { sessionId });
  try {
    assert(
      (await archived.log.records()).some(
        (record) => record.value.type === 'user.message' && record.value.text === original,
      ),
    );
  } finally {
    archived.dispose();
  }
});
