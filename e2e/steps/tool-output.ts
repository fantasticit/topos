// Cucumber 按场景绑定 this。
/* eslint-disable prefer-arrow-callback */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { After, Then, When } from '@cucumber/cucumber';
import {
  createProcessContext,
  openWorkspaceContext,
  type ModelTransport,
  type TransportRequest,
} from '@topos/core';
import { createInProcessConnector, runCli } from '@topos/cli';
import { ToposHost } from '@topos/host';
import { observeRun, sessionId, tempRoot, workspaceId } from '../support/host.ts';

const full = '原始证据😀\\n"'.repeat(6000);
const calls = Array.from({ length: 6 }, (_, index) => ({ callId: `read-${index}`, name: 'Read' }));

interface OutputWorld {
  outputRoot?: string;
  outputHome?: string;
  outputHost?: ToposHost;
  outputRequests?: TransportRequest[];
}

function transport(requests: TransportRequest[]): ModelTransport {
  return {
    id: 'output-budget-model',
    async *stream(request) {
      requests.push(request);
      yield { type: 'message_start', messageId: `m-${requests.length}` };
      if (requests.length === 1) {
        for (const call of calls) {
          yield { type: 'tool_call_start', ...call };
          yield {
            type: 'tool_call_input_delta',
            callId: call.callId,
            partialJson: JSON.stringify({ path: 'large.txt' }),
          };
          yield { type: 'tool_call_end', callId: call.callId };
        }
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

async function prepare(world: OutputWorld) {
  world.outputRoot = await tempRoot();
  world.outputHome = path.join(world.outputRoot, 'home');
  world.outputRequests = [];
  const files = path.join(world.outputRoot, 'files');
  await mkdir(files);
  await writeFile(path.join(files, 'large.txt'), full);
  return { files, model: transport(world.outputRequests) };
}

After(async function (this: OutputWorld) {
  await this.outputHost?.dispose();
});

When('桌面宿主并行读取多个大文件', async function (this: OutputWorld) {
  const { files, model } = await prepare(this);
  const host = new ToposHost({
    home: this.outputHome,
    homedir: this.outputRoot,
    env: {},
    transport: model,
  });
  this.outputHost = host;
  await host.createWorkspace(workspaceId, workspaceId, files);
  await host.upsertModel(
    {
      id: 'bdd',
      displayName: '验收模型',
      baseUrl: 'http://127.0.0.1:9',
      model: 'bdd',
      fillUsage: [],
      contextWindow: 8192,
    },
    'test-key',
  );
  await host.selectModel('bdd');
  await host.createSession(sessionId, workspaceId);
  const result = await observeRun(host, '读取大文件');
  assert.equal(result.status.reason, undefined);
});

When('CLI 并行读取多个大文件且没有可选策略贡献', async function (this: OutputWorld) {
  const { files, model } = await prepare(this);
  const runtime = createProcessContext({
    home: this.outputHome,
    homedir: this.outputRoot,
    env: {},
  });
  const workspace = await openWorkspaceContext(runtime, {
    userId: 'local',
    workspaceId,
    root: files,
  });
  workspace.dispose();
  runtime.dispose();
  const catalog = path.join(this.outputRoot!, 'catalog');
  await mkdir(catalog);
  await writeFile(
    path.join(catalog, 'plugin-catalog.json'),
    JSON.stringify({ version: 1, profile: 'cli', entries: [] }),
  );
  const env = {
    TOPOS_HOME: this.outputHome,
    TOPOS_USER: 'local',
    TOPOS_WORKSPACE: workspaceId,
    TOPOS_PLUGIN_CATALOG_ROOT: catalog,
    TOPOS_MODEL_BASE_URL: 'http://127.0.0.1:9',
    TOPOS_MODEL_API_KEY: 'test-key',
    TOPOS_MODEL: 'bdd',
    TOPOS_MODEL_CONTEXT_WINDOW: '8192',
  };
  const err: string[] = [];
  const code = await runCli(
    ['run', '读取大文件', '--json'],
    { out: () => {}, err: (value) => err.push(value) },
    {
      env,
      homedir: this.outputRoot,
      connect: createInProcessConnector({ modelTransport: model, homedir: this.outputRoot }),
    },
  );
  assert.equal(code, 0, err.join('\n'));
});

Then('下一次模型请求收到有界结果且原件引用仍可恢复', async function (this: OutputWorld) {
  assert.equal(this.outputRequests?.length, 2);
  const messages = this.outputRequests[1]!.messages.filter((message) => message.role === 'tool');
  const blocks = messages
    .flatMap((message) => message.content)
    .filter((block) => block.kind === 'tool_result');
  assert.deepEqual(
    blocks.map((block) => block.callId),
    calls.map((call) => call.callId),
  );
  const framed = messages.map(({ role, content }) => ({ role, content }));
  assert.ok(JSON.stringify(framed).length <= Math.floor(8192 / 18) * calls.length);
  const runtime = createProcessContext({
    home: this.outputHome,
    homedir: this.outputRoot,
    env: {},
  });
  try {
    for (const block of blocks) {
      assert.equal(block.isError, false);
      const locator = /[a-f0-9]{64}/u.exec(block.output)?.[0];
      assert.ok(locator);
      assert.equal(new TextDecoder().decode(await runtime.blobs.get(locator)), full);
    }
  } finally {
    runtime.dispose();
  }
});
