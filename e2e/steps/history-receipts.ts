// Cucumber 按场景绑定 this。
/* eslint-disable prefer-arrow-callback */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInProcessConnector, runCli } from '@topos/cli';
import { After, Given, Then, When } from '@cucumber/cucumber';
import { openSessionContext, type SessionEvent, type TransportRequest } from '@topos/core';
import type { ToposHost } from '@topos/host';

import {
  model,
  observeRun,
  openHost,
  prepareSession,
  sessionId,
  tempRoot,
  workspaceId,
} from '../support/host.ts';

import { openContextHost } from '../support/context-host.ts';

const evidence = '历史原始证据😀'.repeat(5000);
const requirement = '长期约束必须保留原文';
const currentInput = '继续原来的任务';

interface ReceiptWorld {
  receiptRoot?: string;
  receiptHost?: ToposHost;
  receiptRequests?: TransportRequest[];
}

After(async function (this: ReceiptWorld) {
  await this.receiptHost?.dispose();
});

Given('旧会话日志包含完整工具事务和长期要求', async function (this: ReceiptWorld) {
  this.receiptRoot = await tempRoot();
  const initial = model('reply');
  const host = openHost(this.receiptRoot, initial.transport);
  this.receiptHost = host;
  await prepareSession(host);
  await host.upsertModel(
    {
      id: 'bdd',
      displayName: '验收模型',
      baseUrl: 'http://127.0.0.1:9',
      model: 'bdd',
      fillUsage: [],
      // 窗口需容纳真实宿主的工具定义和输出预留，仍远小于两份历史结果。
      contextWindow: 32768,
    },
    'test-key',
  );
  const workspace = await host.workspaceOf(workspaceId);
  const session = openSessionContext(workspace, { sessionId });
  try {
    const events: SessionEvent[] = [{ type: 'user.message', text: requirement }];
    for (let index = 0; index < 2; index += 1) {
      events.push(
        { type: 'assistant.message', toolCalls: [{ callId: `history-${index}`, name: 'Read' }] },
        { type: 'tool.result', callId: `history-${index}`, name: 'Read', output: evidence },
      );
    }
    events.push(
      ...Array.from({ length: 12 }, (_, index): SessionEvent => ({
        type: 'user.message',
        text: `近期输入${index}`,
      })),
    );
    await session.log.append(events);
  } finally {
    session.dispose();
  }
});

When('桌面宿主重启并在原会话继续处理', async function (this: ReceiptWorld) {
  assert(this.receiptRoot && this.receiptHost);
  await this.receiptHost.dispose();
  const next = model('reply');
  this.receiptRequests = next.requests;
  const host = await openContextHost(this.receiptRoot, next.transport);
  this.receiptHost = host;
  host.selectWorkspace(workspaceId);
  assert((await host.listSessions(workspaceId)).some((entry) => entry.sessionId === sessionId));
  const result = await observeRun(host, currentInput, { attach: false });
  assert.equal(result.status.reason, undefined);
});

Then('模型通过收据保留工具配对和用户原文且执行原件可恢复', async function (this: ReceiptWorld) {
  assert(this.receiptHost && this.receiptRequests);
  assert.equal(this.receiptRequests.length, 1);
  const messages = this.receiptRequests[0]!.messages;
  const content = messages.flatMap((message) => message.content);
  const uses = content.filter((block) => block.kind === 'tool_use').map((block) => block.callId);
  const results = content.filter((block) => block.kind === 'tool_result');
  assert.deepEqual(uses, ['history-0', 'history-1']);
  assert.deepEqual(
    results.map((block) => block.callId),
    uses,
  );
  assert(results.every((block) => block.output !== evidence));
  assert(JSON.stringify(content).includes(requirement));
  assert(JSON.stringify(content).includes(currentInput));
  const workspace = await this.receiptHost.workspaceOf(workspaceId);
  const session = openSessionContext(workspace, { sessionId });
  try {
    const events = (await session.log.records()).map(({ value }) => value);
    assert.equal(
      events.filter((event) => event.type === 'tool.result' && event.output === evidence).length,
      2,
    );
    const receipts = events
      .filter((event) => event.type === 'session.tool-output-receipts')
      .flatMap((event) => event.receipts);
    assert.equal(receipts.length, 2);
    for (const receipt of receipts) {
      assert.equal(
        new TextDecoder().decode(await workspace.process.blobs.get(receipt.locator)),
        evidence,
      );
    }
  } finally {
    session.dispose();
  }
  // 已提交收据由 core 重放；关闭贡献方后，裸宿主继续同一会话仍使用该表示。
  await this.receiptHost.dispose();
  const withoutOwner = model('reply');
  const bare = openHost(this.receiptRoot!, withoutOwner.transport);
  this.receiptHost = bare;
  bare.selectWorkspace(workspaceId);
  assert.equal(
    (await observeRun(bare, '关闭可选能力后继续', { attach: false })).status.reason,
    undefined,
  );
  const continued = withoutOwner.requests[0]!.messages.flatMap((message) => message.content).filter(
    (block) => block.kind === 'tool_result',
  );
  assert.equal(continued.length, 2);
  assert(continued.every((block) => block.output !== evidence));
  assert(!withoutOwner.requests[0]!.tools?.some((tool) => tool.name === 'blob_read'));
});

Then('CLI 顺序重开后仍能使用已提交收据', async function (this: ReceiptWorld) {
  assert(this.receiptHost && this.receiptRoot);
  await this.receiptHost.dispose();
  const catalog = path.join(this.receiptRoot, 'empty-catalog');
  await mkdir(catalog);
  await writeFile(
    path.join(catalog, 'plugin-catalog.json'),
    JSON.stringify({ version: 1, profile: 'cli', entries: [] }),
  );
  const next = model('reply');
  const errors: string[] = [];
  const code = await runCli(
    ['run', '命令行继续原会话', '--session', sessionId, '--json'],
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
        TOPOS_MODEL_CONTEXT_WINDOW: '32768',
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
  const results = next.requests[0]!.messages.flatMap((message) => message.content).filter(
    (block) => block.kind === 'tool_result',
  );
  assert.equal(results.length, 2);
  assert(results.every((block) => block.output !== evidence));
  assert(JSON.stringify(next.requests[0]!.messages).includes(requirement));
});
