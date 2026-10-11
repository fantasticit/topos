/**
 * **召唤提供方被停用时，平台统一取消它名下的召唤**（C8-6 Wire：真宿主 + 真插件运行时的启停 +
 * 真团队插件 + 真外部 Agent 插件）。
 *
 * 链路：用户在「插件」页停用团队插件（`plugin.set-enabled`）→ 那一代排空 → 宿主扫到召唤指向它的会话 →
 * 逐个调登记过的代管方（外部 Agent 插件）的 `release` → 它解绑、掐掉在飞的任务 → 平台落「不带」。
 * 团队插件那时已不在运行，**一步都不靠它**。
 *
 * 判据三头：在飞的那条外部任务被取消、外部绑定没了、下一句交主模型而不是那个命令行。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type {
  ModelStreamChunk,
  ModelTransport,
  TransportRequest,
  WorkspaceContext,
} from '@topos/core';
import { readExternalBinding } from '@topos/plugin-external-agent';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { externalTasks } from '../fixtures/external-owner.js';
import { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { readSessionSummon } from '@/session-summon.js';
import { SAMPLE_PROFILE } from '@host-test/support.js';

import { mixedSupervisor } from '../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../fixtures/external-poll.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const PROVIDER = '@topos/plugin-team';
const PROFILE = {
  id: 'ws-codex-reviewer',
  displayName: '实现边界审阅者',
  description: '审阅实现边界',
  instructions: '只检查实现边界。',
  expert: 'codex-contract-reviewer',
  tools: [],
  runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
};

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      '@topos/plugin-external-agent',
      '@topos/plugin-subagent',
      '@topos/plugin-team',
      '@topos/plugin-work',
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'summon-provider-disable',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

async function writeProfile(workspace: WorkspaceContext): Promise<void> {
  const dir = path.join(workspace.scope.paths.dir, 'agents');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${PROFILE.id}.json`), JSON.stringify(PROFILE));
}

let nextId = 0;

it('停用团队插件：在飞的外部任务被掐掉、外部绑定解除、召唤取消，下一句交主模型', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-summon-provider-disable-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), true);
  const transport = recordingTransport();
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    transport,
    processSupervisor: fixture.supervisor,
    pluginContributions: plugins.host.registry,
  });
  // 带上启停控制：`plugin.set-enabled` 真的让那一代排空。
  installPluginCatalog(host, plugins.host.catalog, plugins.host);
  const call = (method: string, params: Record<string, unknown>) => {
    nextId += 1;
    return dispatchControl(host, { jsonrpc: '2.0', id: nextId, method, params });
  };
  const binding = () =>
    readExternalBinding(host.process.docs, 's1', { userId: host.userId, workspaceId: 'w1' });
  try {
    await host.upsertModel(SAMPLE_PROFILE, 'secret-key');
    await host.selectModel('p1');
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    await host.createSession('s1', 'w1');
    const workspace = await host.workspaceOf('w1');
    await writeProfile(workspace);
    await call('summon.select', {
      workspaceId: 'w1',
      sessionId: 's1',
      provider: PROVIDER,
      id: PROFILE.id,
    });
    await host.submit('s1', '把这次接口变更过一遍', 'read-only');
    await pollExternal(() => host.requests.list('s1').length).toBe(1);
    host.requests.answer('s1', host.requests.list('s1')[0]!.id, {
      type: 'input',
      outcome: 'answered',
      choiceId: 'authorize-task',
    });
    await pollExternal(async () => (await externalTasks(host, 's1'))[0]?.status).toBe('running');
    /*
     * **「在飞」= 那一句真的到了命令行**。任务记成 running 早于进程拉起与首轮下发；在那之前停用，
     * 任务在下发前就被掐掉，后面「下一句不再送去命令行」那一格就无从区分。
     */
    await pollExternal(() => fixture.prompts.length).toBe(1);

    await call('plugin.set-enabled', { pluginId: '@topos/plugin-team', enabled: false });

    await pollExternal(async () => (await externalTasks(host, 's1'))[0]?.status).toBe('cancelled');
    await pollExternal(async () => (await binding()) === undefined).toBe(true);
    // 取消的次序是「收回代管方（解绑）→ 落『不带』」：解绑可见时「不带」可能还在路上。
    await pollExternal(async () => readSessionSummon(workspace, 's1')).toBeUndefined();
    await pollExternal(() => host.sessions.require('s1').phase).toBe('idle');

    await host.submit('s1', '接着说', 'read-only');
    await pollExternal(() => transport.requests.length).toBe(1);
    expect(fixture.prompts).toHaveLength(1);
  } finally {
    await call('plugin.set-enabled', { pluginId: '@topos/plugin-team', enabled: true }).catch(
      () => undefined,
    );
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}, 30000);
