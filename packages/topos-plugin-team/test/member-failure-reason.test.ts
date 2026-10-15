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
import type { AgentConfig } from '@core/composition/agent';
import { ModelError, type ModelStreamChunk, type ModelTransport } from '@core/model/types';
import type { AgentEvent } from '@core/protocol/index';
import type { WorkItem } from '@topos/plugin-work';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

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
 * 一个**当场被端点拒掉**的模型（401）。
 *
 * 这是第二条**真的不一样**的失败路径，不是同一条的变体：`max_turns` 是循环自己
 * 数出来的伪成功，这一条是模型调用炸在半路。两条最后都汇到 `member.ts` 那一处
 * `reason = …` 的三级兜底，所以**同一个常量变异能同时打到它们**——这正是让
 * 「两次的原因互不相同」这条断言有区分力的前提。
 *
 * 选 401 而不是 429/5xx 是刻意的：`RETRY_POLICIES` 里 `auth` 的策略是 `none`、
 * `maxRetries` 为 0，**不经退避**。换成可重试的类别，这条单测会被退避拖成秒级。
 */
function refusingEndpoint(): ModelTransport {
  return {
    id: 'refusing-endpoint',
    // eslint-disable-next-line require-yield
    async *stream(): AsyncIterable<ModelStreamChunk> {
      throw new ModelError('MODEL_AUTH_FAILED', '端点拒绝了这次请求：凭据无效', {
        status: 401,
        category: 'auth',
      });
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

  /**
   * **上一条被一个常量满足，所以必须有这一条。**
   *
   * 实测：把 `member.ts` 那处 `reason = …` 写死成 `'失败'`，上一条**零红**——
   * 「非空」这个判据正是屏幕上只写着「失败」那一幕本身。本仓为同一件事付过学费并
   * 写下了做法（`openspec/changes/topos-observability/tasks.md`：「`errorCode` 写死成
   * 最『像』的那个常量时 0 条红——正确反应是**补一条走完全不同失败路径的用例**」）。
   *
   * 判据仍然不碰措辞（那归运行时），只问一件事：**两条不同的失败路径不许给出同一句话。**
   * 写死任何常量都当场红，而任何一句真的说明了原因的话都过得去。
   */
  it('两条不同的失败路径给的不是同一句话——写死一个"失败"就在这里露馅', async () => {
    const byTurns = await runFailing(toolLooping());
    const byRefusal = await runFailing(refusingEndpoint());

    const reasonOf = (seen: readonly AgentEvent[]): string =>
      (
        memberFramesOf(seen).find((event) => event.type === MEMBER_STATUS_FRAME) as
          { reason?: string } | undefined
      )?.reason ?? '';

    expect(reasonOf(byTurns).trim().length > 0).toBe(true);
    expect(reasonOf(byRefusal).trim().length > 0).toBe(true);
    expect(reasonOf(byRefusal)).not.toBe(reasonOf(byTurns));
  });

  /**
   * **这条钉的是"今天长什么样"，不是"应该长什么样"。**
   *
   * 空串是产线真实形态：下游投影把它当成一份结论用来覆盖任务正文，那张卡就整个空掉
   * ——现场看到的正是这一幕。把现状记下来才谈得上判断修在哪一层。
   *
   * **裁决（写在这里，因为下一个人一定会撞上它）**：今天 `summary` 与 `reason` 是
   * **两个不同的通道**——「它得出了什么」与「它为什么没得出」。跑砸时前者本来就没有
   * 内容，而后者在 `member.status` 上有（上面两条钉着）。
   *
   * 若日后决定改成「跑砸时把 `reason` 落进 `summary`」，这条会当场红。**那时要改的是
   * 这条裁决，不是这条断言**：把两个通道并成一个，意味着「结论」这个字段从此可能装着
   * 一句错误信息，所有读 `summary` 的地方（含黑板 `postToBoard`）都得重新过一遍。
   * **放宽成 `toBeDefined()` / 只断非空是错的处置**——`approval.test.ts` 把
   * 「同意没有任何效果」钉成合约，走的就是这条路。要改就连名字带注释一起改，
   * 让这次决定被人看见。与 `@topos/plugin-subagent` 的同名裁决**必须同进同退**。
   */
  it('跑砸时报告帧的 summary 今天是空串——现状记录，不是"应该如此"', async () => {
    const seen = await runFailing();

    const report = memberFramesOf(seen).find((event) => event.type === MEMBER_REPORT_FRAME) as
      { status: string; summary: string } | undefined;

    expect(report?.status).toBe('failed');
    expect(report?.summary).toBe('');
  });

  it('三帧都发，且状态排在报告前——先说怎么收的尾，再说得出了什么', async () => {
    const seen = await runFailing();
    const types = memberFramesOf(seen).map((event) => event.type);

    expect(types).toEqual([MEMBER_STARTED_FRAME, MEMBER_STATUS_FRAME, MEMBER_REPORT_FRAME]);
  });
});
