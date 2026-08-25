/**
 * **在界面上停用一个能力块，下一次运行真的不装它。**
 *
 * 这条是 Wire：`capabilityStatesOf` 自己那几条用例只证明解析对，证明不了
 * `run-wiring.ts` 去读了盘上那份偏好。判据因此落在**传输层收到的请求**上
 * ——那是模型真正看见的那一份（`agent.tools` 不作数，core 那边修过一个两者不一致的缺陷）。
 *
 * 同时钉住裁决一：**停用是下次运行生效**。这一轮的工具表在 `createAgent` 那一刻
 * 就定死了，中途热插会让「模型可见即已记录」当场断掉（与 `teamAdmin.select` 同源）。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { writeDisabledCapabilities } from '@/capability-state.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 起一次真运行，把模型收到的工具名交出来。`before` 在提交之前跑。 */
async function toolsSeenByModel(
  before?: (host: ToposHost) => Promise<void>,
  env: Readonly<Record<string, string>> = {},
): Promise<readonly string[]> {
  const transport = recordingTransport();
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-cap', 'w1');
      await before?.(host);
      await host.submit('s-cap', '干点活', 'workspace-write');
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
    },
    { transport, env },
  );
  return (transport.requests[0]?.tools ?? []).map((tool) => tool.name);
}

describe('盘上那份能力块偏好真的进装配', () => {
  it('停用子代理之后，下一次运行的工具表里没有 subagent_start', async () => {
    const names = await toolsSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['subagent']));
    });

    expect(names).not.toContain('subagent_start');
    // 只关掉它自己：工作项与记忆一个都不许跟着走。
    expect(names).toContain('work_create');
    expect(names).toContain('memory_write');
  });

  /**
   * **这条从前还顺手召唤了一个专家团，那一行删掉了。**
   *
   * 「关掉 `team` + 会话里带着一个团」这个组合此后当场抛（`SUMMON_NEEDS_CAPABILITY`，
   * 判据在 `summon-capability.test.ts`）：它是用户实测报上来的那个缺陷——主理人正文
   * 照样进提示词、派活工具一个没有，模型只能在正文里道歉，而整条路上没有一处响。
   * 留着那一行等于把那个缺陷钉成合约（本仓的 `approval.test.ts` 为「同意无效」
   * 干过一次同样的事）。
   *
   * 本条的主张与那次召唤无关，去掉之后一字未减：**这一块关掉就连管理面也不装**。
   */
  it('停用团队之后，连团队管理面都不装——第一个团队也召集不了', async () => {
    const names = await toolsSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['team']));
    });

    expect(names).not.toContain('team_start');
    expect(names).not.toContain('blackboard_write');
    expect(names).toContain('work_create');
  });

  it('停用工作项时依赖它的三块一并消失，而记忆与技能照旧', async () => {
    const names = await toolsSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['work']));
    });

    expect(names).not.toContain('work_create');
    expect(names).not.toContain('subagent_start');
    expect(names).not.toContain('workflow_load');
    expect(names).not.toContain('team_start');
    expect(names).toContain('memory_write');
    expect(names).toContain('Skill');
  });

  it('钉死的那几块盘上写了也停不掉——界面上本来就不给开关', async () => {
    const names = await toolsSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['memory', 'artifact', 'skill']));
    });

    expect(names).toContain('memory_write');
    expect(names).toContain('artifact_publish');
    expect(names).toContain('Skill');
  });

  it('环境变量拨过的那一档压过盘上的偏好——部署方说了算', async () => {
    const names = await toolsSeenByModel(
      async (host) => {
        await writeDisabledCapabilities(host.process.docs, new Set(['subagent']));
      },
      { TOPOS_SUBAGENT: '1' },
    );

    expect(names).toContain('subagent_start');
  });
});

/**
 * **知识库那一块：工具与提示词标志同进同出。**
 *
 * 这两条不是同一件事的两种说法，而是**两处独立的装配**，且它们不一致时的失败形态
 * 刚好相反：
 *
 *  - 目录进了 `HOST_PROMPT_DIRS`、标志没并进 `promptContext.flags` →
 *    `assemblePrompt` 对 `when: …` 抛 `UNKNOWN_FLAG`，**整份系统提示词当场装不出来**，
 *    这一轮跑不完，下面那个 `idle` 永远等不到（本条会超时红）。
 *  - 标志声明了、工具没挂 → **一个字都不报**：模型读着一段教它怎么维护知识库的说明，
 *    手里却一件 `wiki_*` 都没有。这一条只有靠模型请求里的工具表才看得见。
 *
 * 判据因此落在**同一次真运行**上：工具表按前缀数，而"这一轮跑到了 idle"本身就是
 * 提示词装配没抛的证据。按前缀而不是逐条点名工具全名，是为了不把插件内部的命名
 * 钉成本宿主的合约——这里要证的是"那一块装上了没有"。
 */
describe('知识库这一块在桌面宿主上真的装上了', () => {
  it('缺省开：模型请求的工具表里有 wiki_ 那一批', async () => {
    const names = await toolsSeenByModel();

    expect(names.filter((one) => one.startsWith('wiki_')).length).toBeGreaterThan(0);
  });

  /**
   * 关掉之后**工具一件不剩，而别的块一个都不许跟着走**——它的 `requires` 是空的。
   *
   * 这一条同时是标志那一半的反向证据：关掉时若标志还是真（或者反过来，关掉时把
   * 标志一并撤成"未声明"），这一轮同样走不到 `idle`。
   */
  it('在界面上停用之后，下一次运行一件 wiki_ 工具都没有，且别的块照旧', async () => {
    const names = await toolsSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['wiki']));
    });

    expect(names.filter((one) => one.startsWith('wiki_'))).toEqual([]);
    expect(names).toContain('work_create');
    expect(names).toContain('memory_write');
    expect(names).toContain('Skill');
  });
});
