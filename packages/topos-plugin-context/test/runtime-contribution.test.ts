import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  type PluginRuntimeServices,
} from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { contextConfigOf } from '@/runtime';
import { makeAgentFixture, type AgentFixture } from './support/agent';

describe('上下文运行贡献通过通用事实解释策略', () => {
  let fixture: AgentFixture;
  beforeEach(async () => {
    fixture = await makeAgentFixture();
  });
  afterEach(async () => {
    await fixture.cleanup();
  });
  async function patch(facts: Partial<PluginRuntimeServices>) {
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, CONTEXT_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    try {
      return await registrar.runtimeContexts[0]!.contribution.contribute({
        run: fixture.run,
        config: {
          modelName: 'fixture',
          deploymentMode: 'workspace-write',
          requiredEnforcement: 'full',
        },
        services: {
          daemonHealth: () => ({
            state: 'running',
            reason: 'healthy',
            supervision: 'platform',
            pid: 1,
            lastScheduledEpochMs: 1,
          }),
          ...facts,
        },
      });
    } finally {
      registrar.dispose();
    }
  }
  it('未知宿主仅安装回读工具，不自行启用压缩', async () => {
    const result = await patch({});
    expect(result.toolExtensions).toHaveLength(1);
    expect(result.extensions).toBeUndefined();
    expect(result.promptFlags).toEqual({ compaction: false });
  });
  it('管理压缩前必须获得生命周期身份', async () => {
    await expect(patch({ hostKind: 'desktop' })).rejects.toThrow();
  });
  it('命令行读取环境窗口且只提醒，未声明窗口不安装策略', async () => {
    const configured = await patch({
      hostKind: 'cli',
      lifecycleId: 'cli',
      configuration: (key) =>
        key === 'environment' ? { TOPOS_MODEL_CONTEXT_WINDOW: '2000' } : undefined,
    });
    expect(contextConfigOf(configured)).toMatchObject({ limitTokens: 2000, mode: 'notify' });
    expect((await patch({ hostKind: 'cli', lifecycleId: 'cli' })).extensions).toBeUndefined();
  });
  it('自身配置优先于模型及旧桌面偏好，非法窗口只提供假定提醒', async () => {
    const configured = await patch({
      hostKind: 'desktop',
      lifecycleId: 'desktop',
      configuration: (key) =>
        key === 'topos.context'
          ? { contextWindow: 900, autoCompact: true }
          : { autoCompact: false },
    });
    expect(contextConfigOf(configured)).toMatchObject({ limitTokens: 900, mode: 'auto' });
    expect(configured.promptFlags).toEqual({ compaction: true });
    const invalid = await patch({
      hostKind: 'desktop',
      lifecycleId: 'desktop',
      configuration: () => ({ contextWindow: '900' }),
    });
    expect(contextConfigOf(invalid)).toMatchObject({
      limitTokens: 1_000_000,
      mode: 'notify',
      limitSource: 'assumed',
    });
  });
  it('运行未显式选择档案时读取模型配置当前项', async () => {
    const result = await patch({
      hostKind: 'desktop',
      lifecycleId: 'desktop',
      modelProfiles: () => ({
        currentId: 'current',
        profiles: [
          {
            id: 'current',
            displayName: '当前模型',
            model: 'fixture',
            baseUrl: 'http://127.0.0.1',
            fillUsage: [],
            contextWindow: 1600,
          },
        ],
        secrets: {},
        bindings: {},
      }),
    });
    expect(contextConfigOf(result)).toMatchObject({ limitTokens: 1600, mode: 'auto' });
  });
});
