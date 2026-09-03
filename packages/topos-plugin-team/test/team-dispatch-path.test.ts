/**
 * **团长派活那条路，从模型手上的工具面一路走到成员执行体。**
 *
 * 现场诊断说「`work_create` + `assignee=member` 只能标记分配关系，不能触发执行」，
 * 于是模型退回 `subagent_start`——而子代理看不到黑板，团队那一半机制整个空转。
 * 这条用例钉的就是那句诊断的真假：**判据落在"执行体真的被叫起来了没有"**，
 * 而且每一步都走模型真能填的那个入参（`assignee` / `member` / `status` /
 * `parallelChildren`），不直接写存储——直接写存储证明不了这条路对模型可达。
 *
 * `work-dispatch.test.ts` 测的是"什么时候派"，本文件测的是"模型这么填，派不派得出去"。
 * 端到端那一环另有 `packages/topos-host/test/work-executors-wire.test.ts`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { dispatchingWorkStore } from '@topos/plugin-work';
import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import { teamWorkContribution } from '@/runtime';
import { MEMBER_ASSIGNEE_KIND, memberParamsOf, type TeamActor, type TeamConfig } from '@/types';
import type { Tool, ToolContext } from '@core/tools/types';
import { createWorkTools } from '@topos/plugin-work';
import { createWorkExecutorRegistry } from '@topos/plugin-work';
import { createWorkStore } from '@topos/plugin-work';
import { applyWorkOperation } from '@topos/plugin-work';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const TEAM: TeamConfig = {
  name: 'solo',
  description: '一个人的团队',
  charter: '把稿子写出来。',
  leader: 'planner',
  members: [
    { name: '撰稿', expert: 'writer', writable: true },
    { name: '核查', expert: 'fact-checker' },
  ],
};

/** 工具面不读上下文里的任何东西（与 `test/work/work-tools.test.ts` 同一条）。 */
const CTX = {} as ToolContext;

/** 模型在入参模式里看到的那一栏说明。取不到就是空串——断言据此照样红。 */
function fieldDescription(tool: Tool, field: string): string {
  const property = tool.inputSchema.properties[field] as { description?: unknown } | undefined;
  return typeof property?.description === 'string' ? property.description : '';
}

interface Harness {
  readonly create: Tool;
  readonly update: Tool;
  /** 被执行体真的接手的那些项，按顺序。 */
  readonly started: string[];
  /** 被叫起来的成员名，按顺序——"派给谁"错了的话，只看标识看不出来。 */
  readonly members: string[];
}

/** 团长身份 + 派发挂点 + 一个记账的成员执行体。真存储、真树、真闸门。 */
async function makeLeader(): Promise<Harness> {
  return makeHarness({ team: TEAM.name, role: 'leader' });
}

/** 同一套装配，换成员身份——`teamAssignee` 的缺省那一档只在这一侧才接管。 */
async function makeMember(member: string): Promise<Harness> {
  return makeHarness({ team: TEAM.name, role: 'member', member });
}

async function makeHarness(actor: TeamActor): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-team-dispatch-'));
  roots.push(root);
  const events = createLocalEventStore({ root }) as EventStore<unknown>;
  const raw = createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const started: string[] = [];
  const members: string[] = [];
  const registry = createWorkExecutorRegistry({
    onStalled: (one) => {
      throw new Error(`不该停摆：${one.kind} / ${one.workId}`);
    },
    executors: {
      /*
       * **键是派发键**（`MEMBER_ASSIGNEE_KIND`），不是 `'member'`：成员那一支已经改走
       * `ExtensionAssignee` 信封，写字面量的话这条执行体永远不会被叫到，
       * 而那条项会安静地停在进行中——正是本文件要防的那件事。
       */
      [MEMBER_ASSIGNEE_KIND]: {
        start: (item) => {
          started.push(item.id);
          members.push(memberParamsOf(item.assignee) ?? '(不是成员)');
        },
      },
    },
  });
  const [create, update] = createWorkTools({
    store: dispatchingWorkStore({ store: raw, registry }),
    ...teamWorkContribution({ actor, config: TEAM }),
  });
  return { create: create as Tool, update: update as Tool, started, members };
}

describe('团长把活派给成员', () => {
  it('work_create（assignee=member）+ work_update（in_progress）：成员执行体真的被叫起来', async () => {
    const leader = await makeLeader();

    const created = await leader.create.execute(
      { id: 'w1', title: '写第一稿', assignee: 'member', member: '撰稿' },
      CTX,
    );
    // **建出来的那一刻不派**：那时它还是待办，谁都没在跑它。
    expect([created.ok, leader.started.length]).toEqual([true, 0]);

    const pushed = await leader.update.execute({ id: 'w1', status: 'in_progress' }, CTX);

    expect(pushed.ok).toBe(true);
    expect(leader.started).toEqual(['w1']);
    expect(leader.members).toEqual(['撰稿']);
  });

  /**
   * **两个人的活并排建在根层，两个人都起得来**（`topos-team-orchestration` D4）。
   *
   * 这一条上一版断言的是相反的事：根层恒为串行，第二条撞 `layer-busy` 推不动，
   * 于是团长必须先建一个并行容器再把活挂进去。**那条根层规矩一个字没改**，
   * 改的是它管谁——层锁是为**流程步骤**设的，而成员的并发单位是**那一位**：
   * 一个人一次一件，与那件活挂在哪一层无关。
   *
   * 下一条用例（同一位的两件活）守住这条放宽没有滑成"随便几件一起开"。
   */
  it('两条活并排建在根层：两个人都起来了，不必先建并行容器', async () => {
    const leader = await makeLeader();
    await leader.create.execute({ id: 'a', title: '写', assignee: 'member', member: '撰稿' }, CTX);
    await leader.create.execute({ id: 'b', title: '核', assignee: 'member', member: '核查' }, CTX);

    await leader.update.execute({ id: 'a', status: 'in_progress' }, CTX);
    const second = await leader.update.execute({ id: 'b', status: 'in_progress' }, CTX);

    expect(second.ok).toBe(true);
    expect(leader.started).toEqual(['a', 'b']);
    expect(leader.members).toEqual(['撰稿', '核查']);
  });

  /**
   * **放宽的是层，不是人。** 同一位的第二件活照样推不动，而拒绝正文要**指名道姓**
   * 说清那一位此刻在做哪一件——只说一句"忙"的话，团长没有任何线索该去推进谁。
   */
  it('同一个人的两条活：第二条推不动，拒绝里点着那一位和那一件', async () => {
    const leader = await makeLeader();
    await leader.create.execute({ id: 'a', title: '写', assignee: 'member', member: '撰稿' }, CTX);
    await leader.create.execute(
      { id: 'b', title: '再写', assignee: 'member', member: '撰稿' },
      CTX,
    );

    await leader.update.execute({ id: 'a', status: 'in_progress' }, CTX);
    const second = await leader.update.execute({ id: 'b', status: 'in_progress' }, CTX);

    expect(second.ok).toBe(false);
    expect(second.output).toContain('撰稿');
    expect(second.output).toContain('a');
    expect(leader.started).toEqual(['a']);
  });

  /** 同一批活挂到一个标了 `parallelChildren` 的父项下，两个人就真的同时起来。 */
  it('父项标了 parallelChildren：同层两条都推得动，两个成员都起来了', async () => {
    const leader = await makeLeader();
    await leader.create.execute({ id: 'p', title: '这一稿', parallelChildren: true }, CTX);
    await leader.create.execute(
      { id: 'a', title: '写', parentId: 'p', assignee: 'member', member: '撰稿' },
      CTX,
    );
    await leader.create.execute(
      { id: 'b', title: '核', parentId: 'p', assignee: 'member', member: '核查' },
      CTX,
    );

    await leader.update.execute({ id: 'a', status: 'in_progress' }, CTX);
    const second = await leader.update.execute({ id: 'b', status: 'in_progress' }, CTX);

    expect(second.ok).toBe(true);
    expect(leader.started).toEqual(['a', 'b']);
    expect(leader.members).toEqual(['撰稿', '核查']);
  });

  /**
   * **`assignee: 'member'` 却漏了 `member` 字段——这一支唯一能说清话的地方是入参说明。**
   *
   * 用户实测那一轮撞的就是它：模型填了 `assignee: member`，回来一句
   * 「assignee 只能是 self / job / user / member」——它明明照着填了那四个之一。
   * 拒绝正文由 `@topos/plugin-work` 的 `parseAssignee` 拼，而贡献接口只允许
   * `parse` 返回一个裸的 `null`：**这一支没有任何通道说得出"你漏了哪个字段"**
   * （D5 之前那句话是硬编码的「member 必须带 command / member 必须带 member」，
   * 外置之后退化成了「能力块自带的那些各自还要带自己那个字段（见入参说明）」）。
   *
   * 「见入参说明」——那就得让入参说明真的说得清。本包能管的只有这一处，
   * 而它同时要回答模型的第二个问题：**这个团里到底有谁**。名单从团队配置现算，
   * 不写死：写死的那一版在换一个团队之后就在骗人。
   */
  it('member 那一栏的说明：团长这一档点名必填，并列出本团的成员名', async () => {
    const leader = await makeLeader();

    const forgot = await leader.create.execute({ id: 'w1', title: '写', assignee: 'member' }, CTX);
    const described = fieldDescription(leader.create, 'member');

    // 防空头支票：漏了这个字段**真的**建不出来，说明不是在给一个不存在的坑写文档。
    expect(forgot.ok).toBe(false);
    expect(described).toContain('必填');
    for (const name of TEAM.members.map((one) => one.name)) {
      expect(described, `名单里该有 ${name}`).toContain(name);
    }
  });

  /**
   * **成员那一档说的是另一件事，两档不能共用一句话。**
   *
   * 成员身份下 `member` 不填即"本人"（`teamAssignee` 的 `fallback` 接管了缺省，
   * 否则成员每一次没写 assignee 的建项都会被判越权）。给成员也印一句"必填"，
   * 就是在教它去填一个它填了反而会被编排权拒掉的字段——它只能指派给自己。
   */
  it('成员那一档说的是"不填即本人"，不是"必填"', async () => {
    const member = await makeMember('撰稿');

    const described = fieldDescription(member.create, 'member');

    expect(described).not.toContain('必填');
    expect(described).toContain('撰稿');
  });

  /**
   * 名字打错不是"派出去了但没人干"，而是**当场被拒**（`team/authority.ts` 的
   * `member-not-found`）。分得开这两件事，模型才知道该改名字而不是重试。
   */
  it('名单上没有的人：建项就被拒，一个执行体都不起', async () => {
    const leader = await makeLeader();

    const created = await leader.create.execute(
      { id: 'w1', title: '写', assignee: 'member', member: '不存在的人' },
      CTX,
    );

    expect(created.ok).toBe(false);
    expect(leader.started).toEqual([]);
  });
});
