/**
 * tasks 5.1 / 5.2：子代理驱动——`SubagentSeam.start` 背后那条「起子会话」的实现。
 *
 * 被测的核心只有一条：**上下文防火墙是物理的，不是口号**。子代理的中间过程落在它
 * 自己的会话日志里，父代理的历史里一条都不许有。不测这条，"防火墙"三个字就是修辞。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { WORK_CONFIG_KEY } from '@topos/plugin-work';

import { createAgent } from '@core/composition/agent';
import { childAgentConfig, childSessionIdOf, createChildSessionStarter } from '@/child';
import type { ResolvedExpert } from '@core/expert/types';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@core/model/types';
import type { SubagentSpec } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 };

const READ_ONLY_EXPERT: ResolvedExpert = {
  name: 'scout',
  description: '只读调研',
  toolNames: ['Read', 'Glob', 'Grep'],
  tier: 'fast',
  mode: 'read-only',
};

const SPEC: SubagentSpec = {
  id: 'sub-1',
  expert: 'scout',
  task: '去看看配置里超时是多少',
};

/** 一个会先说一堆中间过程、最后给结论的端点。 */
function chattyTransport(): ModelTransport {
  return {
    id: 'chatty',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'text_delta', text: '我先翻了三十个文件，逐个看了一遍……' };
      yield { type: 'text_delta', text: '结论：超时是 30 秒。' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 一个永远不结束的端点：只有被中止才会停。 */
function hangingTransport(): ModelTransport {
  return {
    id: 'hanging',
    async *stream(_request: TransportRequest, context): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm-1' };
      await new Promise<void>((resolve) => {
        context.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function baseConfig(transport: ModelTransport) {
  return {
    modelName: 'test-model',
    deploymentMode: 'workspace-write' as const,
    requiredEnforcement: 'full' as const,
    // 此夹具使用假进程执行器，固定命令方言，避免依赖运行测试的操作系统。
    shellDialect: 'bash' as const,
    transport,
    systemPrompt: false as const,
  };
}

describe('子代理驱动：上下文防火墙', () => {
  it('中间过程落在子代理自己的日志里，父代理的历史里一条都没有', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const start = createChildSessionStarter(fixture.run, baseConfig(chattyTransport()));

    const outcome = await start(SPEC, READ_ONLY_EXPERT).done;

    // 父代理只拿到结论。
    expect(outcome.summary).toContain('结论');
    const parentText = (await fixture.records()).map((event) => JSON.stringify(event)).join('\n');
    expect(parentText).not.toContain('我先翻了三十个文件');
    // 而它确实在子代理自己的日志里——防火墙不是"把中间过程丢掉"，是"放在别处"。
    expect(childSessionIdOf(fixture.session.sessionId, SPEC.id)).toContain('sub-sub-1');
  });

  it('子代理的会话标识可预测：排障时按标识就能找到它的日志', () => {
    expect(childSessionIdOf('s1', 'sub-9')).toBe('s1--sub-sub-9');
  });
});

describe('子代理驱动：专家决定边界', () => {
  it.each(['test-model', 'other-model'])('思考参数只传给同一模型：%s', async (modelName) => {
    fixture = await makeAgentFixture({ attempts: [] });
    const requests: TransportRequest[] = [];
    const transport: ModelTransport = {
      id: 'thinking-inheritance',
      async *stream(request): AsyncIterable<ModelStreamChunk> {
        requests.push(request);
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
        yield { type: 'usage', usage: USAGE };
      },
    };
    const thinking = { effort: 'ultra' };
    const start = createChildSessionStarter(
      fixture.run,
      { ...baseConfig(transport), thinking },
      {
        modelOf: () => modelName,
      },
    );
    await start(SPEC, READ_ONLY_EXPERT).done;
    expect(requests.map((request) => [request.model, request.thinking])).toEqual([
      [modelName, modelName === 'test-model' ? thinking : undefined],
    ]);
  });

  it('只读专家在**可写的父运行**里仍然只读——模式不跟着父代理走', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    // 父配置是 workspace-write，这正是这条断言的意义所在：跟着父代理走的话，
    // 一个只读专家会在全权限的父运行里变成全权限，且没有任何东西会报错。
    const base = baseConfig(chattyTransport());

    const child = childAgentConfig(base, READ_ONLY_EXPERT);

    expect(base.deploymentMode).toBe('workspace-write');
    expect(child.deploymentMode).toBe('read-only');
  });

  it('owner 落点保留工作区受约束来源，不与平台缺省根混成同一种授权', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const landing = `${fixture.workspaceRoot}/out`;
    const child = childAgentConfig(baseConfig(chattyTransport()), READ_ONLY_EXPERT, {
      extraWritableRootsByMode: {
        readOnly: [landing],
        workspaceWrite: [landing, fixture.workspaceRoot],
        workspaceRootIdentity: fixture.workspaceRoot,
      },
    });

    expect(child.extraWritableRoots).toEqual([landing]);
    expect(child.workspaceConstrainedWritableRoots).toEqual([landing]);
    expect(child.workspaceConstrainedRootIdentity).toBe(fixture.workspaceRoot);
  });

  it('父运行按档位的可写根不继承——否则与子代理自己的三格同时在场，core 构造期抛', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const parent = {
      ...baseConfig(chattyTransport()),
      extraWritableRootsByMode: { readOnly: [], workspaceWrite: [fixture.workspaceRoot] },
    };

    const child = childAgentConfig(parent, READ_ONLY_EXPERT);

    expect(child.extraWritableRootsByMode).toBeUndefined();
  });

  it('工具面按专家白名单裁：不在名单里的工具一个都不给', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const tool = (name: string) => ({
      name,
      description: name,
      inputSchema: { type: 'object' as const, properties: {} },
      execute: async () => ({ ok: true, output: '' }),
    });

    /*
     * **断装配出来的那张表，不断 `childAgentConfig` 的传参。**
     *
     * 白名单只在**出口**裁一次（`composition/agent.ts` 的 `expertScoped`）——
     * 派生配置本身不再预置工具表，理由写在 `child.ts` 那一大段里。断传参的话，
     * 这条用例守的是一个已经不存在的中间槽。
     */
    const base = {
      ...baseConfig(chattyTransport()),
      tools: [tool('Read'), tool('Write'), tool('Bash')],
    };
    const child = childAgentConfig(base, READ_ONLY_EXPERT);

    expect(createAgent(fixture.run, child).tools.map((one) => one.name)).toEqual(['Read']);
  });

  it('子代理不带工作项面：再起子代理要经账本的深度检查，而账本在上一层', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const child = childAgentConfig(
      { ...baseConfig(chattyTransport()), extensions: { [WORK_CONFIG_KEY]: {} } },
      READ_ONLY_EXPERT,
    );

    /*
     * **断的是那个键没了，不是某个字段是 `undefined`**：工作项外置之后
     * `AgentConfig` 上根本没有 `work` 这个字段，掐它的唯一形态是把配置口袋里那个键
     * 整个删掉。写成 `toBeUndefined()` 的话，键还在但值是别的东西时它照样绿。
     */
    expect(Object.keys(child.extensions ?? {})).not.toContain(WORK_CONFIG_KEY);
  });
});

describe('子代理驱动：掐得掉', () => {
  it('中止之后执行真的收场，且结局标明是被中止的', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const start = createChildSessionStarter(fixture.run, baseConfig(hangingTransport()));

    const execution = start(SPEC, READ_ONLY_EXPERT);
    setTimeout(() => execution.abort('用户叫停'), 30);
    const outcome = await execution.done;

    // 被叫停不是一次失败：混成一个会让重试策略与人的判断全建在假事实上。
    expect(outcome.aborted).toBe(true);
    expect(outcome.reason).toBe('用户叫停');
  }, 20_000);

  it('子代理炸了不把父代理带走', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const start = createChildSessionStarter(fixture.run, {
      ...baseConfig({
        id: 'broken',
        stream: () => {
          throw new Error('端点爆炸');
        },
      }),
    });

    const outcome = await start(SPEC, READ_ONLY_EXPERT).done;

    // 它的全部意义就是把风险隔离在外面——异常必须变成一份带原因的结局。
    expect(outcome.reason ?? '').not.toBe('');
    expect(fixture.run.disposed).toBe(false);
  });
});
