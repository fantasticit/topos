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

import type { DocStore } from '@topos/core';
import { workRootOf } from '@topos/plugin-work';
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
  it('黑板工具由团队插件按效果声明类别', async () => {
    const root = await newRoot();
    const tools = createTeamTools({ blackboard: boardOf(root), actor: LEADER });

    expect(tools.map((tool) => [tool.name, tool.kind])).toEqual([
      ['blackboard_write', 'write'],
      ['blackboard_read', 'read'],
    ]);
  });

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
    const work = workRootOf(workspace.scope.dir);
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

/**
 * 造一对黑板工具，按名字取一个出来。
 *
 * `withCursors` 是布尔而不是「传 `undefined` 就是不接」：`cursors` 自己的缺省值就是
 * `undefined`，那么写的话「显式不接」会落回缺省，调用点上两者分不开。
 */
function toolOf(
  root: string,
  actor: TeamActor,
  name: 'blackboard_read' | 'blackboard_write',
  withCursors = true,
): (input: unknown) => Promise<{ ok: boolean; output: string }> {
  const cursors: BlackboardCursors | undefined = withCursors ? cursorsOf(root) : undefined;
  const tools = createTeamTools({ blackboard: boardOf(root), actor, cursors });
  const tool = tools.find((one) => one.name === name);
  if (tool === undefined) {
    throw new Error(`这次装出来的工具表里没有 ${name}，用例什么都没测到`);
  }
  return tool.execute as unknown as (input: unknown) => Promise<{ ok: boolean; output: string }>;
}

/**
 * **主题名是模型自由填的字符串，不是标识符。**
 *
 * `blackboard_write` 对主题只有一条校验：非空。因此 `toString` / `constructor` /
 * `__proto__` 都是合法主题，而游标是一张以主题为键的表。表带着 `Object.prototype` 的话：
 *
 *  - 查表拿到的是一个**函数**而不是 `undefined`，`?? 0` 不触发；
 *  - `seq > Function` 经 `NaN` 恒为 `false`——那条结论从写下那一刻起永远算「已读」；
 *  - 写回那侧刚好抵消：`Math.max(fn, seq)` 得 `NaN` → 序列化成 `null` → 下次校验时丢掉。
 *
 * **两个方向抵消成「静默永久不可见」**：盘上看不出异常，屏幕上不报错，那几条结论
 * 再也不冒头。这正是本模块文件头亲自定义为不可接受的那一类失败，只是从另一条路进来的。
 */
describe('主题名带原型的那几个不许自带「已读」', () => {
  const POLLUTING = ['toString', 'constructor', '__proto__'];

  /**
   * **这一条落在判据自己身上，喂的是一份普通对象字面量。**
   *
   * 上面那几条端到端的会经过本模块自己造的游标，因此把三个构造点都换成无原型对象
   * 就能让它们全绿——而界面那一侧的游标来自 `host-parse.ts`，不归本模块管。
   * 查表这一层必须**独立成立**：构造点可以再长出来，查表只有一条路。
   */
  it('拿一份普通对象字面量当游标也数得对——判据不许去问原型', () => {
    const entries = POLLUTING.map((topic, index) => ({ topic, seq: index + 1 }));

    expect(unreadCountOf(entries, {})).toBe(3);
  });

  it('用原型上的名字当主题：未读照数、读一次照样回落、再写一条又冒出来', async () => {
    const root = await newRoot();
    const board = boardOf(root);
    for (const topic of POLLUTING) {
      await board.write({ by: '勘察', topic, content: `${topic} 的结论` });
    }
    expect(await unreadFor(root, LEADER)).toBe(3);

    await advanceWhole(root, LEADER, await boardOf(root).read());
    expect(await unreadFor(root, LEADER)).toBe(0);

    await boardOf(root).write({ by: '复核', topic: '__proto__', content: '改口了' });

    expect(await unreadFor(root, LEADER)).toBe(1);
  });

  /**
   * 落盘再读回来那一趟单独钉一次：`__proto__` 在**序列化与反序列化**两端都可能被吞掉，
   * 而上面那条如果换一个实例读盘失败，症状与"没推进"长得一模一样。
   */
  it('`__proto__` 那个主题的水位换个实例读盘仍在', async () => {
    const root = await newRoot();
    await cursorsOf(root).advance('leader', [{ topic: '__proto__', seq: 7 }], {});

    /*
     * 断言取 `Object.entries` 而不是 `toEqual({ __proto__: 7 })`：对象字面量里的
     * `__proto__:` 是**设原型**的语法糖，7 不是对象所以整句被忽略——那个期望值其实是
     * 一个空对象，这条会红得莫名其妙。
     */
    expect(Object.entries(await cursorsOf(root).read('leader'))).toEqual([['__proto__', 7]]);
  });
});

/**
 * **自己写下的那一条，写的时候当然已经读过。**
 *
 * 控制面读取的未读读者恒是团长（`node/team-control.ts`），而团长自己写的共同前提也在
 * 同一块板上（`prompts/68-team.md` 教的就是用 `blackboard_write` 留共同前提）。游标只在
 * `blackboard_read` 那一下推进，而同一份提示词教的是「按那个主题 `blackboard_read`」
 * ——团长自己那几个主题的水位因此永远不动，**未读在最典型的流程里回落不到 0**。
 * 「它会回落」是这一格存在的全部理由（D3），到不了 0 等于没修。
 */
describe('自己写的不算自己的未读', () => {
  it('团长留两条前提、成员回一条结论、团长按主题读那一条——未读回落到 0', async () => {
    const root = await newRoot();
    const write = toolOf(root, LEADER, 'blackboard_write');
    expect(await write({ topic: '共同前提', content: '范围是这三块' })).toMatchObject({ ok: true });
    expect(await write({ topic: '交付标准', content: '每人交一段结论' })).toMatchObject({
      ok: true,
    });
    await boardOf(root).write({ by: '勘察', topic: 'wi-1', content: '结论' });
    // 先钉住"此刻确实只剩成员那一条没看"：两条前提已经在写下的那一刻算读过了。
    expect(await unreadFor(root, LEADER)).toBe(1);

    expect(await toolOf(root, LEADER, 'blackboard_read')({ topic: 'wi-1' })).toMatchObject({
      ok: true,
    });

    expect(await unreadFor(root, LEADER)).toBe(0);
  });

  it('成员写的只记进成员自己那一份，团长的未读一条不少', async () => {
    const root = await newRoot();

    await toolOf(root, SCOUT, 'blackboard_write')({ topic: 't1', content: '结论' });

    expect([await unreadFor(root, SCOUT), await unreadFor(root, LEADER)]).toEqual([0, 1]);
  });

  /**
   * **水位是一个数，表达不出「读过第 2 条但没读过第 1 条」。**
   *
   * 所以同主题里夹着别人没看过的时，自己再写一条也一个字不推——那一条自己的因此被
   * 多算一次未读（读一遍即自愈），而反过来是别人的结论被划成已读、从此不冒头。
   * 两个方向的代价差着量级，与 `coversUnread` 同一条判断。
   */
  it('同主题里夹着别人没看过的，自己再写一条也不许把它划过去', async () => {
    const root = await newRoot();
    await boardOf(root).write({ by: '勘察', topic: 't1', content: '别人的' });

    await toolOf(root, LEADER, 'blackboard_write')({ topic: 't1', content: '我的' });

    // 两条都还挂着：别人那条本来就没看，自己那条是有意的保守多算。
    expect(await unreadFor(root, LEADER)).toBe(2);
  });

  it('没接游标的装配照写不误——盘上不落任何游标', async () => {
    const root = await newRoot();

    const result = await toolOf(
      root,
      LEADER,
      'blackboard_write',
      false,
    )({
      topic: 't1',
      content: '结论',
    });

    expect([result.ok, await unreadFor(root, LEADER)]).toEqual([true, 1]);
  });
});

/** 一份记得住键的内存 `DocStore`。够这一层用：游标只 `read` / `write` 两个动作。 */
function memoryDocs(state: { readonly keys: string[]; readonly docs: Map<string, string> }) {
  return {
    async read(key: string): Promise<string | null> {
      state.keys.push(key);
      return state.docs.get(key) ?? null;
    },
    async write(key: string, contents: string): Promise<void> {
      state.keys.push(key);
      state.docs.set(key, contents);
    },
    async exists(key: string): Promise<boolean> {
      return state.docs.has(key);
    },
    async delete(key: string): Promise<boolean> {
      return state.docs.delete(key);
    },
    async list(): Promise<readonly string[]> {
      return [...state.docs.keys()];
    },
  } as unknown as DocStore;
}

function newState(): { readonly keys: string[]; readonly docs: Map<string, string> } {
  return { keys: [], docs: new Map<string, string>() };
}

/**
 * **团队名与读者名一路通到文档键**，而两者都来自用户与模型（控制面那条还是直接从
 * RPC 参数拿的）。`encodeURIComponent` 不转义 `.!~*'()` 六个字符，其中 `.` 会让 `..`
 * 原样穿过去，`*` 在 Windows 上根本建不出文件。
 *
 * 这六个字符的额外转义**从写下那天起就没有守护者**：夹具里团队名恒为 `analysis`，
 * 把整个 `.replace(...)` 删掉，本文件此前每一条都绿。防护在，守护者不在。
 */
describe('团队名与读者名进文档键之前先转义', () => {
  /**
   * **一个叫 `..` 的团队不许把游标写到别的目录去。**
   *
   * 判据落在**落点**上而不是"存得住读得回"上：键是绝对路径（`root` 是绝对路径），而
   * `LocalDocStore` 对绝对键先走一次 `path.relative`——那一步**会把 `..` 归一掉**，
   * 于是没有转义时这份游标安静地落到 `<root>/leader.json`，读回来还一切正常。
   * 按"读得回"来判，删掉转义照样全绿。
   */
  it('团队名叫 `..` 也只能落在游标目录里', async () => {
    const root = await newRoot();
    const docs = createLocalDocStore({ root });
    const traversing = openBlackboardCursors({ docs, root, team: '..' });

    await traversing.advance('leader', [{ topic: 't1', seq: 3 }], {});

    expect([
      (await docs.list(`${root}/blackboard-cursors`)).length,
      await traversing.read('leader'),
    ]).toEqual([1, { t1: 3 }]);
  });

  it('六个字符一个都不许原样进键——产物只剩 `A-Za-z0-9-_%`', async () => {
    const state = newState();
    const cursors = openBlackboardCursors({
      docs: memoryDocs(state),
      root: '/ws/work',
      team: "..a*b'c",
    });

    await cursors.advance('member:d.e!f~g()', [{ topic: 't1', seq: 1 }], {});

    const key = [...state.docs.keys()][0] ?? '';
    expect(key).toMatch(/^\/ws\/work\/blackboard-cursors\/[A-Za-z0-9%_-]+\/[A-Za-z0-9%_-]+\.json$/);
  });
});

/**
 * **一份读坏了的游标文档退化成「一条都没读过」，不抛、也不当真。**
 *
 * 这三种输入此前一条夹具都没有：`JSON.parse` 的 catch、`topics` 不是对象、
 * 有效与无效条目混着。把逐条校验退化成 `(topics ?? {}) as BlackboardCursor` 全绿，
 * 而后果是 `{"t1":"abc"}` 被当成合法水位——比较随即退成字符串比较，`seq > 'abc'`
 * 经 `NaN` 恒为 `false`，那个主题从此永远算已读。
 */
describe('游标文档坏掉时退化成「一条都没读过」', () => {
  /** 把一段任意正文塞进这位读者的游标文档，再看这一层读出什么。 */
  async function cursorFrom(raw: string): Promise<Record<string, number>> {
    const state = newState();
    const cursors = openBlackboardCursors({
      docs: memoryDocs(state),
      root: '/ws/work',
      team: TEAM,
    });
    // 先让它自己算一次键：键的形状是那一层的私事，用例不该照抄一份。
    await cursors.read('leader');
    state.docs.set(state.keys[0] ?? '', raw);
    return cursors.read('leader') as Promise<Record<string, number>>;
  }

  it('不是 JSON', async () => {
    expect(await cursorFrom('{ 半截')).toEqual({});
  });

  it('`topics` 不是对象', async () => {
    expect([await cursorFrom('{"topics":5}'), await cursorFrom('null')]).toEqual([{}, {}]);
  });

  /**
   * 两句断言合在一条里，是因为**第二句单独立不住**：`cursorSeqOf` 的 `typeof` 那一层
   * 已经把「自有属性但不是数字」兜掉了，所以就算这里退化成 `as`，未读数照样是 1。
   * 有区分力的是第一句（读出来的到底是什么），第二句写在旁边只是把后果说清楚。
   */
  it('有效与无效混着：只留下真的水位，坏的那几条丢掉', async () => {
    const cursor = await cursorFrom('{"topics":{"t1":"abc","t2":3,"t3":1.5,"t4":-1,"t5":null}}');

    // 退成字符串比较的话 `1 > "abc"` 经 NaN 是 false，那条结论从此不冒头。
    expect([cursor, unreadCountOf([{ topic: 't1', seq: 1 }], cursor)]).toEqual([{ t2: 3 }, 1]);
  });
});

/**
 * **`sinceSeq` 那一支今天连生产者都没有**：`blackboard_read` 的 schema 里没有这一格
 * （`tools.ts` 的 `READ_SCHEMA` 只有 `topic` / `by` / `limit`），控制面那条读黑板的
 * RPC 认得 `sinceSeq`，但它不推游标。
 *
 * 它因此是一条**纯前瞻的守卫**：哪天有人把 `sinceSeq` 接进 schema（一行的事），
 * 若没有这条用例，把 `coversUnread` 里那半句删掉不会有任何一处红——而那时的症状是
 * 一次增量读把它没交付的那一截划成已读。`advance` 是公开方法，这条从外面钉得住。
 */
describe('前瞻：带 `sinceSeq` 的读取一条都不推', () => {
  it('哪怕交付了那个主题上的全部记录也不推——游标与 `sinceSeq` 之间的那一截没进结果', async () => {
    const root = await newRoot();
    await boardOf(root).write({ by: '勘察', topic: 't1', content: 'a' });
    await boardOf(root).write({ by: '复核', topic: 't1', content: 'b' });
    const entries = await boardOf(root).read({ sinceSeq: 1 });

    await cursorsOf(root).advance(blackboardReaderOf(LEADER), entries, { sinceSeq: 1 });

    expect(await unreadFor(root, LEADER)).toBe(2);
  });
});
