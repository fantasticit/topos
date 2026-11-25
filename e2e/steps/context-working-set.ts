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
  await this.receiptHost.archiveSession(sessionId);
  assert.equal(
    (await this.receiptHost.listSessions(workspaceId)).some(
      (entry) => entry.sessionId === sessionId,
    ),
    false,
  );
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
