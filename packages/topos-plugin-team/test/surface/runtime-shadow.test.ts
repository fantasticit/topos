/**
 * **「这份档案是一条通道的影子，不是一位能被指派任务的角色。」**
 *
 * 用户的原话点破了它：「不是用 codex 直接成为 agent，而是可以基于 codex 创建一个
 * agent，外部 agent 本质上是一个运行时」（`topos-agent-modal-builders` D1）。
 *
 * 判据只看结构，**不看显示名也不看描述**：那两样是表现层（`topos/no-presentation-assertion`
 * 连断言都不许），而且用户改一次文案判据就失效。
 */
import { describe, expect, it } from 'vitest';

import type { AgentProfile } from '@/agent-profile.js';
import { isRuntimeShadow } from '@/surface/runtime-shadow.js';

function profile(patch: Partial<AgentProfile>): AgentProfile {
  return {
    id: 'reviewer',
    displayName: '代码评审员',
    description: '复核改动',
    instructions: '只报阻断问题',
    expert: 'reviewer',
    tools: [],
    writable: true,
    runtime: { kind: 'topos' },
    ...patch,
  };
}

describe('运行时的影子', () => {
  /** 「本机发现」当年铸的那一份：标识与 agent 名都是那条通道的名字。 */
  it('标识与 agent 名都是通道名时算影子', () => {
    expect(
      isRuntimeShadow(
        profile({
          id: 'local-codex',
          expert: 'local-codex',
          runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
        }),
      ),
    ).toBe(true);
  });

  /**
   * **词表改过名，盘上那些档案没改。** 本机 Claude 那一家从前叫 `claude-code`
   * （产品名），现在叫 `claude`（厂商名），而存量文件仍是 `local-claude-code.json`。
   * 只认逐字相等的判据会把它们漏掉——漏掉的表现就是那一行照旧摆在 Agent 那一档上。
   */
  it('词表改名前铸的那一份也算影子', () => {
    expect(
      isRuntimeShadow(
        profile({
          id: 'local-claude-code',
          expert: 'local-claude-code',
          runtime: { kind: 'local-cli', provider: 'claude', command: 'claude' },
        }),
      ),
    ).toBe(true);
  });

  /**
   * **「基于 codex 创建的一位角色」不是影子。** 这正是用户要的那条路：
   * 同一条通道可以承载多位各有职责的 Agent，把它们一起挡掉就是把功能删了。
   */
  it('自己起了名字的角色不算影子，哪怕跑在同一条通道上', () => {
    expect(
      isRuntimeShadow(
        profile({
          id: 'codex-reviewer',
          expert: 'codex-reviewer',
          runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
        }),
      ),
    ).toBe(false);
  });

  it('名字以旧通道标识开头的自建角色也不算影子', () => {
    expect(
      isRuntimeShadow(
        profile({
          id: 'local-codex-reviewer',
          expert: 'local-codex-reviewer',
          runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
        }),
      ),
    ).toBe(false);
  });

  /**
   * **agent 名与标识分家即有自己的身份。** 用户把这一位派出去时用的是 `expert`；
   * 它与通道名不同，说明这份档案回答过「我是谁」这个问题。
   */
  it('标识落在通道命名空间里但 agent 名是自己的，不算影子', () => {
    expect(
      isRuntimeShadow(
        profile({
          id: 'local-codex',
          expert: 'nightly-reviewer',
          runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
        }),
      ),
    ).toBe(false);
  });

  /** 内置与远程那两种运行方式根本没有「本机发现」那条来路。 */
  it('内置与远程运行方式不可能是影子', () => {
    expect(isRuntimeShadow(profile({ id: 'local-codex', expert: 'local-codex' }))).toBe(false);
    expect(
      isRuntimeShadow(
        profile({
          id: 'local-codex',
          expert: 'local-codex',
          runtime: { kind: 'a2a', agentCardUrl: 'https://127.0.0.1/a2a' },
        }),
      ),
    ).toBe(false);
  });

  /**
   * **不许拿别家的通道名去套。** `local-claude-*` 这个前缀属于 claude 那一家；
   * 一份跑在 codex 上、却叫 `local-claude` 的档案不是 codex 的影子。
   */
  it('前缀属于别家通道时不算影子', () => {
    expect(
      isRuntimeShadow(
        profile({
          id: 'local-claude',
          expert: 'local-claude',
          runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
        }),
      ),
    ).toBe(false);
  });
});
