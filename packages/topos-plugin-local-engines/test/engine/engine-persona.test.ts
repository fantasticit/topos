/**
 * 会话召唤的人格交到引擎：Codex 走 thread 级 `developerInstructions`，人格变了作废原生会话
 * （下一轮新建、重建上下文）。只断言参数与任务记录，不断言人格正文以外的文字。
 */
import { describe, expect, it } from 'vitest';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import { retargetEnginePersona } from '@/engine/engine-task.js';
import type { ProviderTurn } from '@/ports.js';
import { claudeSessionOptions } from '@/providers/claude-session.js';
import { codexThreadParams } from '@/providers/codex-params.js';
import type { ExternalSessionBinding } from '@/session-binding.js';
import type { ExternalTask } from '@/task-types.js';
import type { ExternalManager } from '@/task-manager.js';

function turnOf(overrides: Partial<ProviderTurn> = {}): ProviderTurn {
  return {
    profile: engineProfile(externalEngineOf('codex')!, 'gpt-test'),
    cwd: '/workspace',
    prompt: '',
    signal: new AbortController().signal,
    emit: async () => undefined,
    access: { level: 'workspace-write' },
    ...overrides,
  };
}

describe('Claude 的会话选项', () => {
  it('有人格即原样附在原生系统提示后面；没有就只用原生的', () => {
    const claude = (overrides: Partial<ProviderTurn>) =>
      claudeSessionOptions(
        turnOf({ profile: engineProfile(externalEngineOf('claude-cli')!, 'sonnet'), ...overrides }),
        {},
        undefined,
        () => ({}) as never,
      ).systemPrompt;
    expect(claude({ instructions: '示例人格正文' })).toEqual({
      type: 'preset',
      preset: 'claude_code',
      append: '示例人格正文',
    });
    expect(claude({})).toEqual({ type: 'preset', preset: 'claude_code' });
  });
});

describe('Codex 的 thread 级参数', () => {
  it('有人格即带 developerInstructions（原样），没有就不带', () => {
    expect(codexThreadParams(turnOf({ instructions: '示例人格正文' }))).toMatchObject({
      developerInstructions: '示例人格正文',
    });
    expect(codexThreadParams(turnOf())).not.toHaveProperty('developerInstructions');
  });
});

function managerWith(task: ExternalTask) {
  let saved = task;
  const manager = {
    repository: {
      mutateOwned: async (
        _id: string,
        _session: string,
        _workspace: string,
        change: (latest: ExternalTask) => Promise<ExternalTask>,
      ) => {
        saved = await change(saved);
        return saved;
      },
      save: async (next: ExternalTask) => next,
    },
  } as unknown as ExternalManager;
  return { manager, current: () => saved };
}

const binding = { sessionId: 's', workspaceId: 'w' } as ExternalSessionBinding;
const persona = { name: '示例人格', instructions: '示例人格正文' };

describe('任务上的人格对齐', () => {
  it('人格变了：换上新人格，作废原生会话与投递游标', async () => {
    const { manager, current } = managerWith({
      id: 't',
      revision: 1,
      providerSessionId: 'native-1',
      contextDelivery: {
        generation: 1,
        delivered: [],
        throughSeq: 4,
        providerSessionId: 'native-1',
      },
    } as unknown as ExternalTask);
    await retargetEnginePersona(manager, binding, 't', persona);
    expect(current().persona).toEqual(persona);
    expect(current().providerSessionId).toBeUndefined();
    expect(current().contextDelivery?.invalidated).toBe(true);
  });

  it('人格没变：原生会话照旧续接', async () => {
    const { manager, current } = managerWith({
      id: 't',
      revision: 1,
      providerSessionId: 'native-1',
      persona,
    } as unknown as ExternalTask);
    await retargetEnginePersona(manager, binding, 't', { ...persona });
    expect(current().providerSessionId).toBe('native-1');
    expect(current().revision).toBe(1);
  });
});
