/**
 * 黑板的**未读游标**（`topos-team-orchestration` D3）。
 *
 * 黑板是只追加的一条流，能数的只有累计写入数——**一个只增不减的计数器答不了
 * 「现在该做什么」**。加一个「读到哪儿」的游标之后，数出来的才是真正的未读。
 *
 * ## 「读一次回落到 0」是这一格存在的全部理由
 *
 * `topos-team-activity` D5 当初把这一格空着，理由逐字是上面那句。因此这份用例的重心
 * **不在"数得出 3"**（累计计数器也数得出 3），而在**回落**：读过之后必须归零，
 * 之后新写的又必须重新冒出来。少了回落那一段，这一格与它取代的那个坏计数器无法区分。
 *
 * ## 两个存储面各司其职，不合并
 *
 * 流只追加（`EventStore`），游标可变（`DocStore`，原子写）。把游标写进只追加流，
 * 就得靠"最后一条"来重建当前值，而那正是只追加流最不擅长的查询。因此这里用**真的**
 * 临时目录 + `createLocalDocStore`：换一个实例重新读盘仍读得回来，是被测性质之一。
 *
 * ## 游标按 `{team, reader}` 分，不按团队分
 *
 * 成员也读黑板。一份全团共用的游标会让团长的未读被成员的读取清掉——那时屏幕上那格
 * 恒为 0，而团长一条都没看过。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@core/composition/tools';
import { createLocalDocStore } from '@core/store/local/doc-store';
import { createLocalEventStore } from '@core/store/local/event-store';
import { openBlackboard, type Blackboard } from '@/blackboard';
import {
  blackboardReaderOf,
  openBlackboardCursors,
  unreadCountOf,
  type BlackboardCursors,
  type CursorMark,
} from '@/blackboard-cursor';
import { createTeamTools } from '@/tools';
import type { TeamActor, TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { wiring } from './support/wiring';

const TEAM = 'analysis';
const LEADER: TeamActor = { team: TEAM, role: 'leader' };
const SCOUT: TeamActor = { team: TEAM, role: 'member', member: '勘察' };

const TEAM_CONFIG: TeamConfig = {
  name: TEAM,
  description: '分析团队',
  leader: 'analyst',
  members: [{ name: '勘察', expert: 'scout' }],
  charter: '把这次分析做完',
};

let fixture: AgentFixture | undefined;

const roots: string[] = [];

async function newRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-team-cursor-'));
  roots.push(root);
  return root;
}

function boardOf(root: string): Blackboard {
  return openBlackboard({ store: createLocalEventStore({ root }), team: TEAM });
}

/** **每次都造新实例**：游标要落盘才算数，共享内存的假货会让这条性质无条件通过。 */
function cursorsOf(root: string): BlackboardCursors {
  return openBlackboardCursors({ docs: createLocalDocStore({ root }), root, team: TEAM });
}

/**
 * 把一批**整读**的结果并进这位读者的游标。
 *
 * 第三个参数是「这次是怎么读的」，`{}` 表示没有窄读（没带 `by`、没带 `limit`）。
 * 它是必填的、没有缺省——缺省值只有一个可能的取值，而那正是最危险的那句话：
 * 一个忘了传的调用点会安静地把没交付的东西划成已读。**窄读那一层另有一组用例**
 * （见下面「窄读不许把没交付的条目划成已读」）。
 */
async function advanceWhole(
  root: string,
  actor: TeamActor,
  entries: readonly CursorMark[],
): Promise<void> {
  await cursorsOf(root).advance(blackboardReaderOf(actor), entries, {});
}

/** 此刻这位读者还有几条没看。 */
async function unreadFor(root: string, actor: TeamActor): Promise<number> {
  const entries = await boardOf(root).read();
  const cursor = await cursorsOf(root).read(blackboardReaderOf(actor));
  return unreadCountOf(entries, cursor);
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  await fixture?.cleanup();
  fixture = undefined;
});

describe('黑板未读：只追加的流 + 一个可变的游标', () => {
  it('写 3 条未读 3；团长读一次回落到 0；再写 1 条未读 1', async () => {
    const root = await newRoot();
    const board = boardOf(root);
    for (const topic of ['t1', 't2', 't3']) {
      await board.write({ by: '勘察', topic, content: `${topic} 的结论` });
    }
    expect(await unreadFor(root, LEADER)).toBe(3);

    // 团长读一次：推进到本次结果里的最大 seq。
    const seen = await boardOf(root).read();
    await advanceWhole(root, LEADER, seen);
    expect(await unreadFor(root, LEADER)).toBe(0);

    await boardOf(root).write({ by: '复核', topic: 't4', content: '又一条' });
    expect(await unreadFor(root, LEADER)).toBe(1);
  });

  it('同一主题再写一条照样冒出来——它是又一条记录，不是一次改写', async () => {
    const root = await newRoot();
    await boardOf(root).write({ by: '勘察', topic: 't1', content: '初稿' });
    await advanceWhole(root, LEADER, await boardOf(root).read());
    expect(await unreadFor(root, LEADER)).toBe(0);

    await boardOf(root).write({ by: '勘察', topic: 't1', content: '改口了' });

    expect(await unreadFor(root, LEADER)).toBe(1);
  });

  it('成员读掉的不算团长读过——一份共用游标会让团长的未读恒为 0', async () => {
    const root = await newRoot();
    await boardOf(root).write({ by: '勘察', topic: 't1', content: '结论' });

    await advanceWhole(root, SCOUT, await boardOf(root).read());

    expect([await unreadFor(root, SCOUT), await unreadFor(root, LEADER)]).toEqual([0, 1]);
  });

  it('按主题读只推进那一个主题，别的主题一条都不许被顺手划掉', async () => {
    const root = await newRoot();
    const board = boardOf(root);
    await board.write({ by: '勘察', topic: 't1', content: 'a' });
    await board.write({ by: '复核', topic: 't2', content: 'b' });

    const onlyT1 = await boardOf(root).read({ topic: 't1' });
    await advanceWhole(root, LEADER, onlyT1);

    expect(await unreadFor(root, LEADER)).toBe(1);
  });

  it('游标只前进不后退——一次按主题的窄读不该把已经读过的翻回未读', async () => {
    const root = await newRoot();
    const board = boardOf(root);
    await board.write({ by: '勘察', topic: 't1', content: 'a' });
    await board.write({ by: '勘察', topic: 't1', content: 'b' });
    await advanceWhole(root, LEADER, await boardOf(root).read());

    /*
     * 只把第一条再喂一遍：它的 seq 比游标小。这里**刻意声明成整读**（`{}`），
     * 好让判据真的落在 `Math.max` 那条只前进的路上——声明成窄读的话，
     * 覆盖判据会先一步把它挡掉，这条就成了在测另一件事。
     */
    const first = (await boardOf(root).read({ topic: 't1' })).slice(0, 1);
    await advanceWhole(root, LEADER, first);

    expect(await unreadFor(root, LEADER)).toBe(0);
  });

  it('别的团队的记录进不了本团的游标——两团共用一条流，隔离靠记录里的团队名', async () => {
    const root = await newRoot();
    await boardOf(root).write({ by: '勘察', topic: 't1', content: '本团的' });
    await openBlackboard({ store: createLocalEventStore({ root }), team: 'design' }).write({
      by: '排版',
      topic: 't1',
      content: '别团的',
    });

    // 本团只看得见自己那一条，因此读一次就该清干净。
    await advanceWhole(root, LEADER, await boardOf(root).read());

    expect(await unreadFor(root, LEADER)).toBe(0);
  });

  it('没读过的读者拿到的是一份空游标，不是一次报错', async () => {
    const root = await newRoot();

    expect(await cursorsOf(root).read(blackboardReaderOf(LEADER))).toEqual({});
  });
});

/**
 * **推进发生在 `blackboard_read` 这一下**，不是别处。
 *
 * 游标只有一个诚实的推进时机：**真的把内容交给读者的那一刻**。挂在别处（打开面板、
 * 拉一次增量）都会把"送到眼前"当成"看过了"，而那正是这一格从坏计数器换成游标要修的
 * 那件事。
 *
 * 这几条判据落在**工具执行之后游标的样子**上：只断言 `createTeamTools` 收得下这个
 * 参数，是在测装配而不是测行为。
 */
describe('读黑板这一下推进游标', () => {
  /** 造一对接了游标的黑板工具，并把 `blackboard_read` 交出来。 */
  function readToolOf(
    root: string,
    actor: TeamActor,
  ): (input: unknown) => Promise<{ ok: boolean; output: string }> {
    const tools = createTeamTools({
      blackboard: boardOf(root),
      actor,
      cursors: cursorsOf(root),
    });
    const tool = tools.find((one) => one.name === 'blackboard_read');
    if (tool === undefined) {
      throw new Error('这次装出来的工具表里没有 blackboard_read，用例什么都没测到');
    }
    return tool.execute as unknown as (input: unknown) => Promise<{ ok: boolean; output: string }>;
  }

  it('团长调一次 blackboard_read，未读回落到 0', async () => {
    const root = await newRoot();
    const board = boardOf(root);
    for (const topic of ['t1', 't2', 't3']) {
      await board.write({ by: '勘察', topic, content: `${topic} 的结论` });
    }
    expect(await unreadFor(root, LEADER)).toBe(3);

    const result = await readToolOf(root, LEADER)({});

    // 先钉住这一次读真的成功了：一次失败的读也会让下面那句"未读是 0"变得毫无意义。
    expect(result.ok).toBe(true);
    expect(await unreadFor(root, LEADER)).toBe(0);
  });

  it('成员调一次只清成员自己的——团长那一份一条不少', async () => {
    const root = await newRoot();
    await boardOf(root).write({ by: '复核', topic: 't1', content: '结论' });

    await readToolOf(root, SCOUT)({});

    expect([await unreadFor(root, SCOUT), await unreadFor(root, LEADER)]).toEqual([0, 1]);
  });

  it('按主题读只清那一个主题', async () => {
    const root = await newRoot();
    const board = boardOf(root);
    await board.write({ by: '勘察', topic: 't1', content: 'a' });
    await board.write({ by: '复核', topic: 't2', content: 'b' });

    await readToolOf(root, LEADER)({ topic: 't1' });

    expect(await unreadFor(root, LEADER)).toBe(1);
  });

  /**
   * **没交到读者手上的东西，一条都不许被划成已读。**
   *
   * D3 点名要防的就是这个形态，而它此前只贯彻到了**主题之间**（「只看 t1」不动 t2），
   * 没贯彻到**主题之内**：`blackboard.read` 是先过滤、后 `slice(-limit)`，因此一次带
   * `limit` 或 `by` 的读交出去的只是那个主题上未读的一个子集，而按主题取 `Math.max`
   * 会把子集之外的那几条一并划过去。
   *
   * 症状比"数字不准"重得多：那几条结论**从此再也不冒头**，且没有任何一处会报错。
   * 现有那几条用例正好停在这条边界外——把推进改成无条件取最大值，它们一条都不红。
   */
  describe('窄读不许把没交付的条目划成已读', () => {
    /** 同一主题上三条，作者两个：窄读的两条路（`limit` 与 `by`）都能在这块板上走。 */
    async function crowdedBoard(root: string): Promise<void> {
      const board = boardOf(root);
      await board.write({ by: '勘察', topic: 't1', content: '一' });
      await board.write({ by: '复核', topic: 't1', content: '二' });
      await board.write({ by: '勘察', topic: 't1', content: '三' });
    }

    it('`limit` 截断的那一路：只交付了最后一条，前两条仍然是未读', async () => {
      const root = await newRoot();
      await crowdedBoard(root);
      const read = readToolOf(root, LEADER);

      // 三条里只交出最后一条（`slice(-1)`），前两条团长根本没看见。
      expect(await read({ topic: 't1', limit: 1 })).toMatchObject({ ok: true });

      expect(await unreadFor(root, LEADER)).toBe(3);
    });

    it('`by` 过滤的那一路：同主题里别人写的没交付，不许被顺手划掉', async () => {
      const root = await newRoot();
      await crowdedBoard(root);
      const read = readToolOf(root, LEADER);

      expect(await read({ by: '复核' })).toMatchObject({ ok: true });

      expect(await unreadFor(root, LEADER)).toBe(3);
    });

    it('窄读之后再整读一次照样清得干净——拒的是那一次窄读，不是这位读者', async () => {
      const root = await newRoot();
      await crowdedBoard(root);
      const read = readToolOf(root, LEADER);
      await read({ topic: 't1', limit: 1 });

      await read({});

      expect(await unreadFor(root, LEADER)).toBe(0);
    });

    /**
     * `limit` 大到没截断就照推。**这条与上面那条一起把边界钉死**：少了它，一个
     * 「带 `limit` 就一律不推」的实现也能过上面几条，而模型常态就是随手带一个
     * `limit: 20`——那样未读永远不回落，等于把这一格退回成坏计数器。
     *
     * 边界取 `delivered < limit` 而不是 `<=`：`slice(-limit)` 之后手里只剩截断后的
     * 长度，「正好 N 条、一条没截」与「截掉了几条、剩 N 条」在那一层长得一模一样，
     * 因此**正好等于就按坏的算**。第二段断言钉的就是这个保守选择。
     */
    it('`limit` 没截到东西就照推；正好等于则按截断算', async () => {
      const loose = await newRoot();
      await crowdedBoard(loose);
      await readToolOf(loose, LEADER)({ topic: 't1', limit: 9 });

      const exact = await newRoot();
      await crowdedBoard(exact);
      await readToolOf(exact, LEADER)({ topic: 't1', limit: 3 });

      expect([await unreadFor(loose, LEADER), await unreadFor(exact, LEADER)]).toEqual([0, 3]);
    });
  });

  /**
   * **同一轮里的两次读是真的并行。**
   *
   * core 的 `planLanes` 对非 write 工具一律「一次调用一条车道」
   * （`loop/pipeline.ts` 的 `laneKeyOf` 返回 `solo:${index}`），因此模型同一轮发
   * `{topic:'t1'}` 与 `{topic:'t2'}` 两个 `blackboard_read` 会同时跑。而推进游标是一次
   * 读-改-写，`DocStore` 只保证单次写原子、没有比较并交换：两边各读到同一份旧游标、
   * 各写各的，后写的整份盖掉前一份——**一个主题的推进凭空消失，零报错**。
   */
  it('同一轮并行读两个主题，两边的推进都要留下', async () => {
    const root = await newRoot();
    const board = boardOf(root);
    await board.write({ by: '勘察', topic: 't1', content: 'a' });
    await board.write({ by: '复核', topic: 't2', content: 'b' });
    const read = readToolOf(root, LEADER);

    const [first, second] = await Promise.all([read({ topic: 't1' }), read({ topic: 't2' })]);

    // 先钉住两次读都真的成功了：一次失败的读会让下面那句"未读是 0"变得毫无意义。
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(await unreadFor(root, LEADER)).toBe(0);
  });

  it('没接游标的装配一个字不变——工具照读，盘上不落任何游标', async () => {
    const root = await newRoot();
    await boardOf(root).write({ by: '勘察', topic: 't1', content: 'a' });
    const tools = createTeamTools({ blackboard: boardOf(root), actor: LEADER });
    const tool = tools.find((one) => one.name === 'blackboard_read');

    const result = await (tool?.execute as unknown as (input: unknown) => Promise<{ ok: boolean }>)(
      {},
    );

    expect(result.ok).toBe(true);
    expect(await unreadFor(root, LEADER)).toBe(1);
  });
});

/**
 * **接线**：装配出来的那对黑板工具真的带着游标。
 *
 * 这条与上面几条测的不是一件事。上面几条手把游标传进 `createTeamTools`——那证明的是
 * 「传了就会记」；而 `cursors` 是**可选参数**，装配点不传的话，上面每一条连同它们的
 * 断言全部照常绿，产线上的未读数却一次都不会回落。本仓库出过这个形态
 * （`orphanJobsOf`：有实现、有用例、有导出，全仓零调用者）。
 *
 * 判据因此落在**组合根装出来的 agent 的工具表**上，并且验的是**盘上**那份游标——
 * 装配点接错了落点（换一条路径），工具照跑而界面读到的是另一份游标。
 */
describe('接线：装配出来的黑板工具带着游标', () => {
  it('经装配调一次 blackboard_read，工作区里那份游标真的推进了', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const workspace = fixture.workspace;
    const work = workspace.scope.paths.work;
    const board = openBlackboard({
      store: workspace.process.storage.createEventStore(work),
      team: TEAM,
    });
    await board.write({ by: '勘察', topic: 't1', content: '结论' });

    const suite = createToolSuite(fixture.run, {
      modelName: 'm',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      ...wiring({ team: { actor: LEADER, config: TEAM_CONFIG } }),
    } as never);
    const read = suite.tools.find((one) => one.name === 'blackboard_read');
    if (read === undefined) {
      throw new Error('这次装配里没有 blackboard_read，用例什么都没测到');
    }
    // 先钉住"接线之前它确实是未读的"：否则一个恒为 0 的实现也能让下面那句空过。
    const cursors = openBlackboardCursors({ docs: workspace.process.docs, root: work, team: TEAM });
    expect(unreadCountOf(await board.read(), await cursors.read(blackboardReaderOf(LEADER)))).toBe(
      1,
    );

    expect(await read.execute({}, suite.context)).toMatchObject({ ok: true });

    expect(unreadCountOf(await board.read(), await cursors.read(blackboardReaderOf(LEADER)))).toBe(
      0,
    );
  });
});
