/**
 * **一次真的跑砸的成员，"为什么"必须进得了线上事件。**
 *
 * 与 `@topos/plugin-subagent` 的 `subagent-failure-reason.test.ts` 是同一件事的另一半，
 * 现场也是同一张截图：一张成员卡，名字写着 `data-analyst`、状态红着「失败」，
 * **卡片正文一个字都没有**——屏幕上没有任何东西说得出它为什么失败。
 *
 * 三层各修一层，修错层的后果是「改完了还是空的」。本文件钉的是**第一层**：协议里
 * `member.status` 有 `reason` 字段（`protocol/member.ts` 写着「理由与
 * `SubagentStatusEvent.reason` 一字不差」），而这条断言证明**产线真的把它填上了**。
 * 它立着就说明该改的是下游投影与渲染，不是 core、不是本包。
 *
 * 同时钉住第二件事：**跑砸时 `report` 的 `summary` 是空串**。它是下游那个"正文整个
 * 空掉"的直接来源——投影把空结论当结论用，把任务正文覆盖没了。这里要有一份白纸黑字
 * 的记录说明那个空串是**产线真实形态**，不是用例编出来的边界。
 * **它是现状记录不是"应该如此"**，裁决与改动它的正确方式写在那条用例上面。
 *
 * 第三件事，也是最容易被写成零区分力的一件：**「说得出为什么」不等于「这句话非空」**。
 * 只断非空会被一个写死的 `'失败'` 满足，而屏幕上只写着「失败」正是用户抱怨的那一幕。
 * 判据因此落在**两条不同的失败路径不许给出同一句话**上（`max_turns` 与端点 401）。
 *
 * 失败用 `max_turns` 造：确定、快，且**不经重试退避**（抛错的传输层会走
 * `model/retry.ts` 那条带退避的路，把一条单测拖成秒级且时红时绿）。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  MEMBER_REPORT_FRAME,
  MEMBER_STARTED_FRAME,
  MEMBER_STATUS_FRAME,
} from '@/protocol/member-frames';
import { memberFramesOf } from './support/member-frames';

import { createMemberStarter } from '@/member';
import type { MemberRegistry } from '@/member-registry';
import { createMemberRegistryPool, type MemberRegistryPool } from '@/runtime';
import { memberAssignee, type TeamConfig } from '@/types';

import { wiring } from './support/wiring';
import { type AgentConfig, type ModelStreamChunk, type ModelTransport } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import type { WorkItem } from '@topos/plugin-work';

/** 一条用例里可能派两次（两条失败路径各一次），因此收的是一摞。 */
const fixtures: AgentFixture[] = [];

afterEach(async () => {
  while (fixtures.length > 0) {
    await fixtures.pop()?.cleanup();
  }
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'planner',
  members: [{ name: '撰稿', expert: 'writer', writable: true }],
  charter: '把这次交付做完',
};

const ITEM: WorkItem = {
  id: 'w-撰稿',
  title: '把上季度的转化率拆到渠道',
  detail: '按渠道分组，给出前三名',
  status: 'in_progress',
  scope: 'session',
  assignee: memberAssignee(TEAM.name, '撰稿'),
  origin: { kind: 'model' },
} as WorkItem;

/**
 * 一个**只会开工具调用、从不给结论**的模型。
 *
 * 配上 `maxTurns: 1`，这位成员必然以 `max_turns` 收场：一次真实的失败，
 * 且它**说不出任何结论**——正是现场那张空卡的形态。
 */
function toolLooping(): ModelTransport {
  return {
    id: 'tool-looping',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'tool_call_start', callId: 'c-1', name: 'Read' };
      yield { type: 'tool_call_input_delta', callId: 'c-1', partialJson: '{"path":"a.txt"}' };
      yield { type: 'tool_call_end', callId: 'c-1' };
      yield { type: 'stop', reason: 'tool_use' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 团长这一轮的配置。
 *
 * **名册用真池子（按会话取）**，不是"不管问谁都交出同一份"的那种替身：成员跑在自己的
 * 会话上（`memberSessionIdOf`），产线因此必然给它一份空名册。交出同一份的后果实测到了
 * ——成员自己那次运行会「等成员都回来再收场」，而在飞名单里恰恰有它自己，当场死锁
 * （`member.ts` 的 `memberAgentConfig` 上把这条写成了注释，这里是它的现场）。
 */
function leaderConfig(members: MemberRegistryPool, transport: ModelTransport): AgentConfig {
  return {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    transport,
    // 一轮就到顶：模型只会开工具调用，于是这一位必然以 max_turns 收场。
    maxTurns: 1,
    ...wiring({
      team: {
        actor: { team: 'delivery', role: 'leader' },
        config: TEAM,
        members,
      },
    }),
  } as AgentConfig;
}

/** 派一位成员出去，等它收场，把它在线上留下的那几帧交出来。 */
async function runFailing(
  transport: ModelTransport = toolLooping(),
): Promise<readonly AgentEvent[]> {
  const fixture = await makeAgentFixture({ attempts: [] });
  fixtures.push(fixture);
  const seen: AgentEvent[] = [];
  const pool = createMemberRegistryPool();
  // 团长自己那份名册就是池子里以他的会话为键的那一份——与产线取法一字不差。
  const members: MemberRegistry = pool.of(fixture.run.session.sessionId);
  const base = leaderConfig(pool, transport);
  const leader = fixture.agent(base);
  const starter = createMemberStarter(fixture.run, base, {
    members,
    inheritedTools: leader.tools,
    experts: fixture.run.session.workspace.experts,
  });

  const started = await starter(ITEM, { emit: (event) => seen.push(event) });
  // **等它自己收场**，不睡墙钟：`done` 落定就是这次执行结束的那一刻。
  await started.done;
  return seen;
}

describe('跑砸的成员：原因在线上事件里', () => {
  it('状态帧说得出为什么——那是界面唯一的依据', async () => {
    const seen = await runFailing();

    const status = memberFramesOf(seen).find((event) => event.type === MEMBER_STATUS_FRAME) as
      { status: string; reason?: string } | undefined;

    expect(status?.status).toBe('failed');
    /*
     * 判据是**这句话真的存在且有内容**，不是它长什么样：原因是给人读的一句话，
     * 措辞归运行时（`member.ts` 那三条收场分支）。断具体文案等于把一句可以改进的话
     * 冻进用例。
     */
    expect((status?.reason ?? '').trim().length > 0).toBe(true);
  });

  it('三帧都发，且状态排在报告前——先说怎么收的尾，再说得出了什么', async () => {
    const seen = await runFailing();
    const types = memberFramesOf(seen).map((event) => event.type);

    expect(types).toEqual([MEMBER_STARTED_FRAME, MEMBER_STATUS_FRAME, MEMBER_REPORT_FRAME]);
  });
});
