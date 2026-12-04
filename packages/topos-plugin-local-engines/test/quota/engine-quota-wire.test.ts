/**
 * P2-10 接线：清单 `sessionEngines[].quota`（协议 1.14）→ 本插件的用户作用域 control →
 * 运行时门面 → 用户运行时里那一份 Claude 额度（与引擎会话共用同一个进程监督口）。
 *
 * 判据：平台解析清单后只有 Claude Code 声明了额度；control 答复是宿主要的 `{ quotas }` 形状、只给
 * 本引擎的来源；从真实的 `createExternalOwnedRuntime` 进去，探测进程确实经组合根注入的启动口起在
 * 主目录。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openSessionContext, openWorkspaceContext } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { PluginControlContext, PluginDataScopeHandle } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { EXTERNAL_ENGINES } from '@/engine/engines.js';
import { createExternalHostFacade, createExternalOwnedRuntime } from '@/node/host-runtime.js';
import {
  createExternalEngineQuotaControl,
  EXTERNAL_ENGINE_QUOTA_METHODS,
} from '@/quota/engine-quota-control.js';
import type { ProcessLaunch } from '@/ports.js';
import { fakeAppServer } from '@test/fixtures/engine/fake-codex-app-server.js';
import { fakeClaudeCli } from '@test/fixtures/engine/fake-claude-cli.js';
import { loadRecording } from '@test/fixtures/engine/recording.js';

const usage = loadRecording(
  'claude-catalog-1796132881724.jsonl',
  '5b96d103dc8acc242971b3b5cb8657893af6eabae0bdcc8e0991f57ae0d2cbef',
).find((line) => line.line === 9)!.data;

function scope(): PluginDataScopeHandle {
  return {
    assertActive() {
      return { plugin: { id: '@topos/plugin-local-engines', version: '0.0.1', generation: 1 } };
    },
  } as PluginDataScopeHandle;
}

const context = { userScope: scope(), workspaceId: 'workspace-a' } as PluginControlContext;

describe('清单声明', () => {
  it('协议 1.14；两个引擎都声明额度 control，且已登记在 controls 里', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const parsed = parseToposPluginManifest(text);

    expect(JSON.parse(text).toposPlugin.protocol).toBe('1.14');
    const quotas = parsed.declares.sessionEngines?.map((engine) => [engine.id, engine.quota]);
    expect(quotas).toEqual([
      ['codex', 'local-engines.engines.codex.quota'],
      ['claude-cli', 'local-engines.engines.claude.quota'],
    ]);
    expect(EXTERNAL_ENGINE_QUOTA_METHODS).toEqual([
      'local-engines.engines.codex.quota',
      'local-engines.engines.claude.quota',
    ]);
    expect(EXTERNAL_ENGINES.map((engine) => engine.quota)).toEqual(
      quotas?.map(([, quota]) => quota),
    );
  });
});

describe('额度 control', () => {
  const snapshot = { sourceId: 'anthropic', state: 'available', window: 'week' } as const;

  it('答复 `{ quotas }`，只为方法所属引擎读', async () => {
    const readEngineQuota = vi.fn(async () => [snapshot]);
    const control = createExternalEngineQuotaControl(() => ({ readEngineQuota }));

    await expect(
      control.handle(context, 'local-engines.engines.claude.quota', { engineId: 'claude-cli' }),
    ).resolves.toEqual({ quotas: [snapshot] });
    expect(readEngineQuota).toHaveBeenCalledWith('claude-cli');
    expect(control.dataScope).toBe('user');
  });

  it('引擎标识与方法不符、方法不认识、运行时不在：拒绝，不读', async () => {
    const readEngineQuota = vi.fn(async () => [snapshot]);
    const control = createExternalEngineQuotaControl(() => ({ readEngineQuota }));
    await expect(
      control.handle(context, 'local-engines.engines.claude.quota', { engineId: 'codex' }),
    ).rejects.toThrow();
    await expect(
      control.handle(context, 'local-engines.engines.unknown.quota', { engineId: 'unknown' }),
    ).rejects.toThrow();
    const absent = createExternalEngineQuotaControl(() => undefined);
    await expect(
      absent.handle(context, 'local-engines.engines.claude.quota', {}),
    ).rejects.toThrow();
    expect(readEngineQuota).not.toHaveBeenCalled();
  });
});

describe('用户运行时', () => {
  it('门面读两个引擎的额度：各经组合根注入的启动口在主目录起一次探测，答复剩余；其他引擎没有额度', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-quota-'));
    const processContext = createProcessContext({ home, homedir: home });
    const claude = fakeClaudeCli({
      onControl: (_process, request) =>
        request.subtype === 'get_usage' ? { ok: usage } : undefined,
    });
    const codex = fakeAppServer({
      onRequest(child, message) {
        const results: Record<string, unknown> = {
          'account/read': { account: { type: 'chatgpt', email: null, planType: 'plus' } },
          'account/rateLimits/read': {
            rateLimits: { primary: { usedPercent: 30, windowDurationMins: 10080 } },
          },
        };
        const result = results[message.method ?? ''];
        if (result !== undefined) {
          const reply = `${JSON.stringify({ id: message.id, result })}\n`;
          child.launch.stdout(new TextEncoder().encode(reply));
        }
        return result !== undefined;
      },
    });
    const cli = {
      launches: claude.launches,
      launch: (options: ProcessLaunch) =>
        options.command === 'codex' ? codex.launch(options) : claude.launch(options),
    };
    const open = (workspaceId: string) =>
      openWorkspaceContext(processContext, { userId: 'local', workspaceId, createIfMissing: true });
    // 录制里的重置时刻是录制后一两天；运行时在构造时取走时钟，所以先把墙钟钉在录制时刻，
    // 否则过了那天额度会被判为已过期。
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1796132881724);
    const runtime = createExternalOwnedRuntime({
      context: processContext,
      userId: 'local',
      lifecycleId: 'lifecycle',
      pid: process.pid,
      env: {},
      processes: { access: { launch: (options) => cli.launch(options) }, close: async () => {} },
      ownerAlive: () => false,
      openWorkspace: open,
      openSession: async (workspaceId, sessionId) =>
        openSessionContext(await open(workspaceId), { sessionId }),
      abortConversations: () => undefined,
      emitWork: () => () => undefined,
      notify: () => undefined,
      audit: async () => undefined,
    });
    const facade = createExternalHostFacade(runtime);
    try {
      const [quota] = await facade.readEngineQuota('claude-cli');
      expect(quota).toMatchObject({ sourceId: 'anthropic', remainingPercent: 75 });
      expect(cli.launches.map((launch) => [launch.command, launch.cwd])).toEqual([
        ['claude', processContext.home],
      ]);
      const [codexQuota] = await facade.readEngineQuota('codex');
      expect(codexQuota).toMatchObject({ sourceId: 'openai', remainingPercent: 70 });
      expect(codex.processes.map((child) => [child.launch.command, child.launch.cwd])).toEqual([
        ['codex', processContext.home],
      ]);
      expect(codex.processes[0]!.stops).toBe(1);
      await expect(facade.readEngineQuota('unknown')).resolves.toEqual([]);
    } finally {
      vi.useRealTimers();
      await runtime.close();
      processContext.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
