import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  readSystemConfig,
  writeSystemConfig,
  type KernelPluginRegistrar,
  type PluginControlContext,
} from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';
import type { ContextUsageResult } from '@/usage';
import { makeAgentFixture, type AgentFixture } from './support/agent';

describe('上下文用量控制面读取真实会话和模型配置', () => {
  let fixture: AgentFixture;
  let registry: KernelPluginRegistrar;
  let context: PluginControlContext;
  beforeEach(async () => {
    fixture = await makeAgentFixture();
    registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, CONTEXT_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    context = {
      process: fixture.runtime,
      adapters: {
        host: {
          readSessionLog: async (workspaceId: string, sessionId: string) => {
            expect([workspaceId, sessionId]).toEqual(['w1', 's1']);
            return fixture.session.log.records();
          },
        },
      },
    };
  });
  afterEach(async () => {
    registry.dispose();
    await fixture.cleanup();
  });
  async function usage(): Promise<ContextUsageResult> {
    return (await registry.controlMethods[0]!.contribution.run(context, {
      workspaceId: 'w1',
      sessionId: 's1',
    })) as ContextUsageResult;
  }
  async function models(): Promise<void> {
    const config = await readSystemConfig(fixture.runtime.docs);
    await writeSystemConfig(fixture.runtime.docs, {
      ...config,
      models: {
        currentId: 'current',
        bindings: {},
        secrets: {},
        profiles: ['current', 'selected'].map((id, index) => ({
          id,
          displayName: id,
          model: id,
          baseUrl: 'http://127.0.0.1',
          fillUsage: [],
          contextWindow: (index + 1) * 1000,
        })),
      },
    });
  }
  it('空历史使用假定窗口，缺少参数在读日志前拒绝', async () => {
    expect(await usage()).toMatchObject({
      estimatedTokens: 0,
      limitTokens: 1_000_000,
      limitSource: 'assumed',
      unsizedBlobs: 0,
    });
    const control = registry.controlMethods[0]!.contribution;
    expect(() => control.run(context, { sessionId: 's1' })).toThrow(TypeError);
    expect(() => control.run(context, { workspaceId: 'w1' })).toThrow(TypeError);
  });
  it('最新运行选择模型和工具快照，按持久来源累计四类用量', async () => {
    await models();
    registry
      .forPlugin('usage-fixture')
      .addModelVisibleEvent<{ payload: { text: string } }>('usage-fixture.note', (event) => ({
        kind: 'message',
        role: 'user',
        content: [{ kind: 'text', text: event.payload.text }],
      }));
    for (const event of [
      { type: 'run.model', runId: 'old', model: 'current', profileId: 'current' },
      { type: 'system.prompt', text: '系统约束' },
      { type: 'user.message', text: '输入', attachments: [{ locator: 'blob:unknown' }] },
      { type: 'assistant.message', toolCalls: [{ callId: 'c1', name: 'read' }] },
      { type: 'tool.result', callId: 'c1', name: 'read', output: '内容' },
      { type: 'extension', extType: 'usage-fixture.note', payload: { text: '已记录的注入内容' } },
      { type: 'run.model', runId: 'r1', model: 'selected', profileId: 'selected' },
      {
        type: 'run.tools',
        runId: 'r1',
        tools: [
          { name: 'read', description: '读取', inputSchema: { type: 'object', properties: {} } },
        ],
      },
      { type: 'run.tools', runId: 'old', tools: [] },
    ] satisfies import('@topos/core').SessionEvent[]) {
      await fixture.session.log.append([event]);
    }
    const result = await usage();
    expect(result).toMatchObject({ limitTokens: 2000, limitSource: 'configured', unsizedBlobs: 1 });
    for (const part of result.parts) {
      expect(part.estimatedTokens, part.kind).toBeGreaterThan(0);
    }
    expect(result.estimatedTokens).toBe(
      result.parts.reduce((sum, part) => sum + part.estimatedTokens, 0),
    );
  });
  it('缺省运行档案回退当前档案，未知显式档案不冒用当前窗口，空工具表为零', async () => {
    await models();
    expect(await usage()).toMatchObject({ limitTokens: 1000, limitSource: 'configured' });
    await fixture.session.log.append([
      { type: 'run.model', runId: 'r1', model: 'missing', profileId: 'missing' },
    ]);
    await fixture.session.log.append([{ type: 'run.tools', runId: 'r1', tools: [] }]);
    expect(await usage()).toMatchObject({ estimatedTokens: 0, limitSource: 'assumed' });
    await fixture.session.log.append([
      { type: 'compaction.summary', summary: '已保存的摘要', replacesThroughSeq: 0 },
    ]);
    expect(
      (await usage()).parts.find((part) => part.kind === 'conversation')?.estimatedTokens,
    ).toBeGreaterThan(0);
  });
});
