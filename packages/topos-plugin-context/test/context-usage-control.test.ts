import {
  EMPTY_SYSTEM_CONFIG,
  SYSTEM_CONFIG_DAMAGED_KEY,
  SYSTEM_CONFIG_KEY,
  writeSystemConfig,
  type ModelProfile,
  type SessionEvent,
} from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { workInjectedEvent } from '@topos/plugin-work';
import { afterEach, describe, expect, it } from 'vitest';

import { contextUsageControl } from '@/context-usage-control.js';

import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function controlContext(agent: AgentFixture): PluginControlContext {
  return {
    home: agent.runtime.home,
    runtime: agent.runtime,
    workspaceId: agent.workspace.workspaceId,
    sessions: {
      list: async (workspaceId) =>
        workspaceId === agent.workspace.workspaceId
          ? [{ workspaceId, sessionId: agent.session.sessionId }]
          : [],
      create: async () => undefined,
      phase: () => 'idle',
    },
    workspace: {
      rootOf: async () => agent.workspace.scope.root,
      contextOf: async () => agent.workspace,
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
  };
}

type UsageResult = {
  readonly estimatedTokens: number;
  readonly limitTokens: number;
  readonly limitSource: string;
  readonly unsizedBlobs: number;
  readonly parts: readonly { readonly kind: string; readonly estimatedTokens: number }[];
};

async function callUsage(
  context: PluginControlContext,
  workspaceId: string,
  sessionId: string,
): Promise<UsageResult> {
  return (await contextUsageControl.handle(context, 'context.usage', {
    workspaceId,
    sessionId,
  })) as UsageResult;
}

async function usageOf(agent: AgentFixture): Promise<UsageResult> {
  return callUsage(controlContext(agent), agent.workspace.workspaceId, agent.session.sessionId);
}

function modelProfile(id: string, contextWindow: number): ModelProfile {
  return {
    id,
    channelId: 'c1',
    displayName: id,
    remoteModelId: id,
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    fillUsage: [],
    contextWindow,
  };
}

async function writeProfiles(
  agent: AgentFixture,
  currentId: string,
  profiles: readonly ModelProfile[],
): Promise<void> {
  await writeSystemConfig(agent.runtime.docs, {
    ...EMPTY_SYSTEM_CONFIG,
    models: {
      currentId,
      bindings: {},
      channels: [
        {
          id: 'c1',
          displayName: '本地渠道',
          protocol: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:9',
          auth: 'none',
        },
      ],
      profiles,
      channelSecrets: {},
    },
  });
}

describe('上下文用量控制贡献', () => {
  it('尚未写入事件的实时空会话返回零用量与假定窗口', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    await expect(usageOf(fixture)).resolves.toMatchObject({
      estimatedTokens: 0,
      limitTokens: 1_000_000,
      limitSource: 'assumed',
      unsizedBlobs: 0,
      parts: [
        { kind: 'system', estimatedTokens: 0 },
        { kind: 'conversation', estimatedTokens: 0 },
        { kind: 'tools', estimatedTokens: 0 },
        { kind: 'injected', estimatedTokens: 0 },
      ],
    });
  });

  it('依据最近运行的思考参数决定是否重放历史思考内容', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await fixture.session.log.append([
      { type: 'user.message', text: '分析' },
      { type: 'assistant.message', text: '答复', reasoning: 'x'.repeat(120_000) },
    ]);
    const usages: number[] = [];
    for (const enabled of [true, false]) {
      await fixture.session.log.append([
        {
          type: 'run.model',
          runId: String(enabled),
          model: 'demo',
          thinking: { toggle: { parameter: 'thinking.type', enabled } },
        },
      ]);
      usages.push((await usageOf(fixture)).estimatedTokens);
    }

    expect(usages[0]).toBeGreaterThan(30_000);
    expect(usages[1]).toBeLessThan(30);
  });

  it('按模型可见来源分类并计入本轮工具定义、模型窗口与未计大小附件', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await writeSystemConfig(fixture.runtime.docs, {
      ...EMPTY_SYSTEM_CONFIG,
      models: {
        currentId: 'p1',
        bindings: {},
        channels: [
          {
            id: 'c1',
            displayName: '本地渠道',
            protocol: 'openai-compatible',
            baseUrl: 'http://127.0.0.1:9',
            auth: 'none',
          },
        ],
        profiles: [
          {
            id: 'p1',
            channelId: 'c1',
            displayName: '测试模型',
            remoteModelId: 'test-model',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            fillUsage: [],
            contextWindow: 200_000,
          },
        ],
        channelSecrets: {},
      },
    });
    const events = [
      { type: 'system.prompt', text: '系统规则'.repeat(100) },
      { type: 'run.model', runId: 'r1', model: 'demo', profileId: 'p1' },
      {
        type: 'run.tools',
        runId: 'r1',
        tools: [
          {
            name: 'Read',
            description: '读取文件'.repeat(100),
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      },
      {
        type: 'user.message',
        text: '请分析这份资料'.repeat(30),
        attachments: [{ locator: 'blob-without-size', mediaType: 'image/png' }],
      },
      { type: 'assistant.message', text: '正在分析' },
      { type: 'tool.result', callId: 'c1', name: 'Read', output: '资料内容'.repeat(40) },
      workInjectedEvent({ text: '当前工作项'.repeat(20) }),
    ] as const satisfies readonly SessionEvent[];
    await fixture.session.log.append(events);

    const usage = await usageOf(fixture);

    expect(usage.limitTokens).toBe(200_000);
    expect(usage.limitSource).toBe('configured');
    expect(usage.unsizedBlobs).toBe(1);
    expect(usage.parts.filter((part) => part.estimatedTokens > 0).map((part) => part.kind)).toEqual(
      ['system', 'conversation', 'tools', 'injected'],
    );
    expect(usage.parts.find((part) => part.kind === 'tools')?.estimatedTokens).toBeGreaterThan(300);
  });

  it('模型配置损坏时沿用统一迁移降级并保留原始配置存档', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await fixture.runtime.docs.write(SYSTEM_CONFIG_KEY, '{ 不是有效 JSON');
    await fixture.session.log.append([{ type: 'user.message', text: '继续' }]);

    const usage = await usageOf(fixture);

    expect(usage).toMatchObject({
      limitTokens: 1_000_000,
      limitSource: 'assumed',
    });
    expect(await fixture.runtime.docs.read(SYSTEM_CONFIG_DAMAGED_KEY)).toBe('{ 不是有效 JSON');
  });

  it('最近运行点名的模型窗口优先于当前默认模型', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await writeProfiles(fixture, 'current', [
      modelProfile('current', 100_000),
      modelProfile('run-profile', 222_000),
    ]);
    await fixture.session.log.append([
      { type: 'run.model', runId: 'r1', model: 'demo', profileId: 'run-profile' },
    ]);

    expect(await usageOf(fixture)).toMatchObject({
      limitTokens: 222_000,
      limitSource: 'configured',
    });
  });

  it('工具定义只取最近运行的同 runId 记录，空工具表计零', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await fixture.session.log.append([
      { type: 'run.model', runId: 'old', model: 'demo' },
      { type: 'run.model', runId: 'current', model: 'demo' },
      { type: 'run.tools', runId: 'current', tools: [] },
      {
        type: 'run.tools',
        runId: 'old',
        tools: [
          {
            name: 'Stale',
            description: '不应计入'.repeat(10_000),
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      },
    ]);

    expect((await usageOf(fixture)).parts.find((part) => part.kind === 'tools')).toEqual({
      kind: 'tools',
      estimatedTokens: 0,
    });
  });

  it('干净的空配置使用统一假定窗口，不生成损坏配置存档', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await fixture.session.log.append([{ type: 'user.message', text: '继续' }]);

    expect(await usageOf(fixture)).toMatchObject({
      limitTokens: 1_000_000,
      limitSource: 'assumed',
    });
    expect(await fixture.runtime.docs.read(SYSTEM_CONFIG_DAMAGED_KEY)).toBeNull();
  });
});

describe('上下文用量控制边界', () => {
  it('拒绝读取宿主会话索引里不存在的会话', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await fixture.session.log.append([{ type: 'user.message', text: '真实会话' }]);

    await expect(callUsage(controlContext(fixture), 'w1', 'missing')).rejects.toMatchObject({
      code: 'CONTEXT_SESSION_NOT_FOUND',
      rpcCode: -32602,
    });
  });

  it('拒绝宿主工作区端口返回与请求不一致的上下文', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const agent = fixture;
    const context = controlContext(agent);
    const workspace = context.workspace;
    if (workspace === undefined) {
      throw new Error('测试上下文缺少工作区端口。');
    }
    const mismatched: PluginControlContext = {
      ...context,
      workspace: {
        ...workspace,
        contextOf: async () => ({ ...agent.workspace, workspaceId: 'other' }),
      },
    };

    await expect(callUsage(mismatched, 'w1', 's1')).rejects.toMatchObject({
      code: 'CONTEXT_WORKSPACE_MISMATCH',
    });
  });

  it('宿主缺少运行时端口时明确降级', async () => {
    await expect(callUsage({ home: '/tmp' }, 'w1', 's1')).rejects.toMatchObject({
      code: 'CONTEXT_RUNTIME_UNAVAILABLE',
    });
  });
});
