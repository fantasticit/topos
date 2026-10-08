/**
 * **接线**：模型把一条指派给成员的工作项推进到进行中 → 那个成员真的跑起来。
 *
 * 每一环都有自己的用例（注册表怎么判、派发挂点什么时候问、成员执行体起什么），
 * 但**没有一条能证明它们接上了**。CLAUDE.md 把这类叫「Wire 未完成不算完成」，
 * 并记着一个同形状的先例：`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者。
 *
 * 判据一律落在**装配出来的东西**上：经 `createToolSuite` 拿到的 `work_update`
 * 发一次真的调用，看那个成员起没起来。不直接调注册表、不直接调派发器。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@core/composition/tools';
import type { AgentEvent } from '@core/protocol/events';
import {
  createWorkExecutorScopeFromSlots,
  workRunContribution,
  type StalledWorkDispatch,
} from '@topos/plugin-work';
import { MEMBER_ASSIGNEE_KIND, memberAssignee, type TeamConfig } from '@/types';
import { teamWorkContribution } from '@/runtime';

import { wiring } from './support/wiring';
import type { Tool } from '@core/tools/types';
import { WORK_DELTA_EVENT, type WorkItem } from '@topos/plugin-work';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';

let fixture: AgentFixture | undefined;
let runtimeClose: (() => Promise<void> | void) | undefined;

afterEach(async () => {
  await runtimeClose?.();
  await fixture?.cleanup();
  fixture = undefined;
  runtimeClose = undefined;
});

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'planner',
  members: [{ name: '撰稿', expert: 'writer', writable: true }],
  charter: '把这次交付做完',
};

function toolNamed(tools: readonly Tool[], name: string): Tool {
  const found = tools.find((tool) => tool.name === name);
  if (found === undefined) {
    throw new Error(`工具表里没有 ${name}`);
  }
  return found;
}

async function makeSuite(events?: (event: AgentEvent) => void) {
  fixture = await makeAgentFixture({ attempts: [textStep('好')] });
  const dispatched: WorkItem[] = [];
  const stalled: StalledWorkDispatch[] = [];
  const provider = {
    create: () => ({
      executors: {
        [MEMBER_ASSIGNEE_KIND]: {
          start: (item: WorkItem) => dispatched.push(item),
        },
      },
      coordination: teamWorkContribution({
        actor: { team: TEAM.name, role: 'leader' },
        config: TEAM,
      }),
      dispose() {},
    }),
  };
  const base = {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    ...(events === undefined ? {} : { events }),
    ...wiring({
      team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM },
      work: {},
    }),
  } as const;
  const contribution = workRunContribution();
  const materialized = await contribution.materialize({
    workspace: fixture.workspace,
    experts: fixture.workspace.experts,
    expertPackages: [],
    model: {},
    policy: {},
  });
  const attachment = await contribution.attach?.({
    run: fixture.run,
    config: {
      ...base,
      extensions: {
        ...base.extensions,
        ...materialized.extensions,
      },
    },
    environment: {},
    input: async () => ({ outcome: 'cancelled' }),
    events: events ?? (() => undefined),
    extensionSlots: {
      consumers: () => [
        {
          owner: { id: '@fixture/team', version: '1.0.0', generation: 1 },
          value: () => provider,
          release() {},
        },
      ],
    },
  });
  if (attachment === undefined) {
    throw new Error('Work 运行附件没有创建');
  }
  runtimeClose = attachment.close;
  const suite = createToolSuite(fixture.run, attachment.config as never);
  return { suite, dispatched, stalled };
}

describe('模型推进一条指派给成员的项，那个成员真的被叫起来', () => {
  it('work_create + work_update 走一遍，执行体拿到的是同一条项', async () => {
    const { suite, dispatched } = await makeSuite();
    await toolNamed(suite.tools, 'work_create').execute(
      { id: 'w1', title: '写第一稿', assignee: 'member', member: '撰稿' },
      suite.context,
    );

    const result = await toolNamed(suite.tools, 'work_update').execute(
      { id: 'w1', status: 'in_progress' },
      suite.context,
    );

    expect(result.ok).toBe(true);
    expect(dispatched.map((item) => item.id)).toEqual(['w1']);
    expect(dispatched[0]?.assignee).toEqual(memberAssignee(TEAM.name, '撰稿'));
  });

  it('自己做的项一个执行体都不叫，也不报停摆', async () => {
    const { suite, dispatched, stalled } = await makeSuite();
    await toolNamed(suite.tools, 'work_create').execute(
      { id: 'w1', title: '我自己做' },
      suite.context,
    );

    await toolNamed(suite.tools, 'work_update').execute(
      { id: 'w1', status: 'in_progress' },
      suite.context,
    );

    expect(dispatched).toEqual([]);
    expect(stalled).toEqual([]);
  });

  it('后台作业没登记执行体时在工具入口拒绝且不进入派发', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const stalled: StalledWorkDispatch[] = [];
    const executorScope = await createWorkExecutorScopeFromSlots(
      { consumers: () => [] },
      { run: fixture.run, config: {}, onStalled: (one) => stalled.push(one) },
    );
    const suite = createToolSuite(fixture.run, {
      modelName: 'm',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      ...wiring({
        work: { executorAccess: executorScope.registry },
      }),
    } as never);
    const created = await toolNamed(suite.tools, 'work_create').execute(
      { id: 'w1', title: '跑测试', assignee: 'job', command: 'echo hi' },
      suite.context,
    );
    expect(created).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(stalled).toEqual([]);
  });

  it('不给注册表时隐藏 job，但 self 仍可创建与推进', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const suite = createToolSuite(fixture.run, {
      modelName: 'm',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      ...wiring(),
    } as never);
    const rejected = await toolNamed(suite.tools, 'work_create').execute(
      { id: 'w1', title: '跑测试', assignee: 'job', command: 'echo hi' },
      suite.context,
    );
    expect(rejected).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(
      await toolNamed(suite.tools, 'work_create').execute(
        { id: 'w2', title: '自己处理', assignee: 'self' },
        suite.context,
      ),
    ).toMatchObject({ ok: true });
    const result = await toolNamed(suite.tools, 'work_update').execute(
      { id: 'w2', status: 'in_progress' },
      suite.context,
    );
    expect(result.ok).toBe(true);
    const missing = await toolNamed(suite.tools, 'work_update').execute(
      { id: 'w1', status: 'in_progress' },
      suite.context,
    );
    expect(missing.ok).toBe(false);
  });
});

/**
 * **界面上「谁在干」那一格，成员项报的是 `topos.team.member`。**
 *
 * 这是 D5 那次线上取值变更的端到端一半（另一半在 `@topos/plugin-work` 的
 * `publish.test.ts`：信封拍平成 `extKind` 而不是 `extension`）。
 *
 * 判据落在**真的发出去的那一帧**上，不落在 `workItemViewOf` 的返回值：帧是界面唯一的
 * 来源，而"造得出正确的视图"与"那份视图真的被发出去了"是两件事——本仓为后者栽过一次
 * （`diffWorkItemViews` 有实现、有用例、全仓零调用者，任务列表点开永远是空的）。
 */
describe('成员项在线上的执行者取值', () => {
  it('发出去的帧里报的是 `topos.team.member`，不是所有插件共用的 `extension`', async () => {
    const frames: AgentEvent[] = [];
    const { suite } = await makeSuite((event) => frames.push(event));

    await toolNamed(suite.tools, 'work_create').execute(
      { id: 'w1', title: '写第一稿', assignee: 'member', member: '撰稿' },
      suite.context,
    );

    const reported = frames
      .flatMap((frame) =>
        frame.type === '$unknown' && frame.unknownType === WORK_DELTA_EVENT ? [frame.payload] : [],
      )
      .flatMap((frame) => [
        ...((frame as { added?: { assignee?: string }[] }).added ?? []),
        ...((frame as { items?: { assignee?: string }[] }).items ?? []),
      ])
      .map((item) => item.assignee);

    // 防空头支票：这次写入确实发了帧，而且帧里就是那一条项。
    expect(reported).toHaveLength(1);
    expect(reported[0]).toBe(MEMBER_ASSIGNEE_KIND);
    expect(reported[0]).not.toBe('extension');
  });
});
