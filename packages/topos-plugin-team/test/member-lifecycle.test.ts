/**
 * **成员的生命周期挂会话，不挂运行**，以及由此改变的收场条件。
 *
 * 用户实测报的那一条：「主会话会主动停止，导致派出去的成员全部被杀了，team 实际
 * 运行不起来」。根因是 `composition/member.ts` 把**父运行的**中止信号接了下去
 * （`beginRun(session, { signal: parent.signal })`），于是团长这一轮一收场，
 * 在飞的成员当场被掐——而成员执行的是一条**会话作用域**的工作项，生命周期挂在了
 * 比事实更低的一层（骨架「生命周期挂在作用域上，引用只许向上」）。
 *
 * 四条性质，每一条都对应一种"看着跑起来了但其实没有"：
 *
 *  1. **父运行 dispose 掐不到成员**——信号是唯一的杀手，摘掉它就够了。
 *  2. **名册掐得掉**——摘了信号不等于没人管得住它；用户按停要连带掐成员。
 *  3. **成员落终态会把团长叫醒**，且醒来拿到的是**通知不是结论**（D5 不动）。
 *  4. **收场条件变严**：轮数预算耗尽这条路不经认领源，仍然不许丢下在飞的成员就收场。
 *
 * 外加一条兜底：**成员没有墙钟上限的话，一个挂死的成员会让整条会话永远转圈**。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { MEMBER_WAKEUP_EVENT } from '@/events';

import { createMemberStarter } from '@/member';
import { createMemberRegistry, type MemberRegistry } from '@/member-registry';
import {
  TEAM_CONFIG_KEY,
  createMemberRegistryPool,
  teamAgentExtension,
  type MemberRegistryPool,
} from '@/runtime';

import { wiring } from './support/wiring';
import type { AgentConfig } from '@core/composition/agent';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@core/model/types';
import type { AgentEvent } from '@core/protocol/index';
import { memberAssignee, type TeamConfig } from '@/types';
import type { WorkItem } from '@topos/plugin-work';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'planner',
  members: [{ name: '撰稿', expert: 'writer', writable: true }],
  charter: '把这次交付做完',
};

function itemFor(member: string, id = `w-${member}`): WorkItem {
  return {
    id,
    title: `${member}要做的事`,
    detail: '细节在这里',
    status: 'in_progress',
    scope: 'session',
    assignee: memberAssignee(TEAM.name, member),
    origin: { kind: 'model' },
  } as WorkItem;
}

/**
 * 一条**卡在模型调用上**的传输层：请求到了先停住，直到调用方放行。
 *
 * 这是"成员还在飞"这个状态的唯一可靠制造方式——固定墙钟 sleep 在慢机器上是 flaky、
 * 在快机器上是白等（`rules/coding-standards.md` §1.7）。
 */
interface Gated extends ModelTransport {
  readonly requests: readonly TransportRequest[];
  /** 请求到达（第 n 次，从 1 数）。 */
  arrived(nth: number): Promise<void>;
  /** 放行：模型吐这段话然后正常收尾。 */
  open(text: string): void;
}

function gatedTransport(): Gated {
  const requests: TransportRequest[] = [];
  let release: (text: string) => void = () => undefined;
  const gate = new Promise<string>((resolve) => {
    release = resolve;
  });
  const seen: (() => void)[] = [];
  return {
    id: 'gated',
    requests,
    arrived(nth: number): Promise<void> {
      if (requests.length >= nth) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        seen.push(() => {
          if (requests.length >= nth) {
            resolve();
          }
        });
      });
    },
    open(text: string): void {
      release(text);
    },
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      for (const notify of [...seen]) {
        notify();
      }
      const text = await gate;
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 团长这一轮的配置。
 *
 * `members` 收的是**一份名册**而不是池子，因为这几条用例要拿着同一份名册直接
 * `begin` / `cancelAll` / `inFlight`。装进配置时包成一个只认这一条会话的池子——
 * 产线那一侧给的是真池子（按会话索引），形状一致，取到的东西一致。
 */
function leaderConfig(
  overrides: Partial<AgentConfig> & { members?: MemberRegistry } = {},
): AgentConfig {
  const { members, ...rest } = overrides;
  return {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    ...wiring({
      team: {
        actor: { team: 'delivery', role: 'leader' },
        config: TEAM,
        ...(members === undefined ? {} : { members: poolOf(members) }),
      },
    }),
    ...rest,
  } as AgentConfig;
}

/** 把一份名册包成池子：不管问哪条会话都交出它。 */
function poolOf(members: MemberRegistry): MemberRegistryPool {
  return { of: () => members, cancel: () => [], drop: () => undefined };
}

describe('成员的中止信号挂会话名册，不挂团长那一次运行', () => {
  it('团长那次运行 dispose 之后，已经派出去的成员照样跑完', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('团长这一轮用不到')] });
    const gate = gatedTransport();
    const members = createMemberRegistry();
    const base = leaderConfig({ transport: gate });
    const leader = fixture.agent(base);
    const starter = createMemberStarter(fixture.run, base, {
      members,
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
    });

    const started = await starter(itemFor('撰稿'), { emit: () => undefined });
    await gate.arrived(1);
    // 团长收场：宿主在 `run-driver.ts` 的 finally 里就是这么干的。
    fixture.run.dispose();
    gate.open('我做完了，结论是三条。');
    const outcome = await started.done;

    expect(outcome.status).toBe('completed');
    expect(outcome.summary).toContain('三条');
  }, 30_000);

  it('名册掐得掉：用户按停时成员以被中断收场，且说得出是谁掐的', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('团长这一轮用不到')] });
    const gate = gatedTransport();
    const members = createMemberRegistry();
    const base = leaderConfig({ transport: gate });
    const leader = fixture.agent(base);
    const starter = createMemberStarter(fixture.run, base, {
      members,
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
    });

    const started = await starter(itemFor('撰稿'), { emit: () => undefined });
    await gate.arrived(1);
    const stopped = members.cancelAll('用户按了停止');
    const outcome = await started.done;

    expect(stopped).toEqual(['w-撰稿']);
    expect(outcome.status).toBe('interrupted');
    expect(outcome.reason).toContain('用户按了停止');
  }, 30_000);

  it('成员不响应中止时，取消仍立即结算名册并解除主运行等待', async () => {
    const members = createMemberRegistry();
    const ticket = members.begin({ workId: 'w-失联成员', member: '撰稿' });

    members.cancelAll('用户按了停止');
    const settled = await members.claimSettled();

    expect(ticket.signal.aborted).toBe(true);
    expect(members.inFlight()).toEqual([]);
    expect(settled).toEqual([
      {
        workId: 'w-失联成员',
        member: '撰稿',
        status: 'interrupted',
        reason: '用户按了停止',
      },
    ]);
  });

  it('成员挂死时墙钟上限把它掐掉并留痕——否则整条会话永远转圈', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('团长这一轮用不到')] });
    const gate = gatedTransport();
    const timedOut: string[] = [];
    // 上限压到 20ms：这不是"睡一会儿再断言"，超时本身就是被测的那条行为。
    const members = createMemberRegistry({
      timeoutMs: 20,
      onTimeout: (entry) => timedOut.push(entry.workId),
    });
    const base = leaderConfig({ transport: gate });
    const leader = fixture.agent(base);
    const starter = createMemberStarter(fixture.run, base, {
      members,
      inheritedTools: leader.tools,
      experts: fixture.run.session.workspace.experts,
    });

    const started = await starter(itemFor('撰稿'), { emit: () => undefined });
    const outcome = await started.done;

    expect(outcome.status).toBe('interrupted');
    expect(timedOut).toEqual(['w-撰稿']);
    // 留痕必须说得出"是超时"，否则它与用户按停在屏幕上完全同形。
    expect(outcome.reason).toContain('20');
  }, 30_000);
});

describe('运行的收场条件：模型说完了，且这次派出去的人都回来了', () => {
  it('成员落终态把团长叫醒，醒来拿到的是通知不是结论', async () => {
    fixture = await makeAgentFixture({
      attempts: [textStep('交给撰稿了'), textStep('看到了，我去黑板取。')],
    });
    const members = createMemberRegistry();
    const agent = fixture.agent(leaderConfig({ members }));
    const ticket = members.begin({ workId: 'w1', member: '撰稿' });

    const started = agent.start({ input: [{ type: 'user.message', text: '开工' }] });
    await until(async () => (fixture!.transport.requests.length >= 1 ? true : undefined));
    ticket.settle({ status: 'completed' });
    await started;

    // 只有"运行还活着"时那一次唤醒才变得成模型请求——请求数就是有区分力的那一层。
    expect(fixture.transport.requests.length).toBe(2);
    const woken = textOfSource(fixture.transport.requests[1], MEMBER_WAKEUP_EVENT);
    expect(woken).toContain('w1');
    expect(woken).toContain('blackboard_read');
    // 唤醒是**信号不是管道**：结论只在黑板上（D5 不动）。
    expect(woken).not.toContain('结论是三条');

    /*
     * 「模型可见即已记录」+「**投影不得凭空拼接**」（design §7 的两条推论）。
     *
     * 判据不是"日志里有这么一条"，而是**日志里那条的正文，与真的送进模型请求的
     * 那一段逐字相同**：包裹说明（"去黑板按 topic=… 取"）若是在投影时拼上去的，
     * 它就是一段模型可见却未被记录的内容，不变量当场破功——而只断言"有这条事件"
     * 对那种写法完全免疫。
     */
    const logged = (await fixture.records()).find(
      (event) => event.type === 'extension' && event.extType === MEMBER_WAKEUP_EVENT,
    );
    const payload = (logged as { payload?: { text?: string } } | undefined)?.payload;
    expect(payload).toMatchObject({ member: '撰稿', workItemId: 'w1', status: 'completed' });
    expect(woken).toBe(payload?.text);
  }, 30_000);

  /**
   * **不经认领源的那几条路也得等。**
   *
   * 认领源挡在轮次里，只管"模型说完了"这一条正常路径。模型调用失败、中止信号到达、
   * 轮数预算耗尽这三条都是**直接从 `runTurns` 返回**的——少了 `settleMembers`，
   * 那三条路上的运行会在成员还在飞的时候就交出终态，而宿主收到终态就会 `dispose`
   * 一切、把界面落回空闲。
   *
   * 判据取在 `run.finished` 发出的**那一刻**名册是不是空的。成员用一个
   * **宏任务**收场：微任务恒早于宏任务，所以模型失败会先进入收尾等待，
   * 成员随后解开它；不含固定墙钟假设，也不是"睡一会儿再断言"。
   */
  it('模型调用炸了这条路也不许丢下在飞的成员就收场', async () => {
    fixture = await makeAgentFixture({ attempts: [{ throws: new Error('端点炸了') }] });
    const members = createMemberRegistry();
    const ticket = members.begin({ workId: 'w1', member: '撰稿' });
    setImmediate(() => ticket.settle({ status: 'completed' }));
    let inFlightAtFinish: readonly { readonly workId: string }[] = [];
    const agent = fixture.agent(
      leaderConfig({
        members,
        events: (event: AgentEvent) => {
          if (event.type === 'run.finished') {
            inFlightAtFinish = members.inFlight();
          }
        },
      }),
    );

    const result = await agent.start({ input: [{ type: 'user.message', text: '开工' }] });

    // 对照：这次运行确实是从"失败"那条路收的场，不是从认领源那条。
    expect(result.status).toBe('error');
    expect(inFlightAtFinish).toEqual([]);
  }, 30_000);
});

/**
 * 一次模型请求里、由某种会话事件投影出来的那段正文。
 *
 * 按 `origin.sourceType` 取而不是"最后一条 user 消息"：投影盖的那个出身戳
 * （`session/provenance.ts`）正是"这段话从哪条日志记录来的"唯一答案，
 * 而这条用例问的就是这个。
 */
function textOfSource(request: TransportRequest | undefined, sourceType: string): string {
  const messages = (request?.messages ?? []) as readonly {
    readonly content: readonly { readonly kind: string; readonly text?: string }[];
    readonly origin: { readonly sourceType: string };
  }[];
  return messages
    .filter((message) => message.origin.sourceType === sourceType)
    .flatMap((message) => message.content)
    .filter((block) => block.kind === 'text')
    .map((block) => block.text ?? '')
    .join('');
}

/** 轮询到条件成立。**不睡固定时长**：那在慢机器上是 flaky、在快机器上是白等。 */
async function until<T>(probe: () => Promise<T | undefined>, budgetMs = 20_000): Promise<T> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('等到超时：条件一直没成立');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * **派生出去的运行不会等团长那份在飞名单——而这是结构上成立的，不是记得清掉的。**
 *
 * 外置之前，名册是 `AgentConfig.members` 上的**一份名册**，顺着 `...base` 传给派生
 * 配置；`memberAgentConfig` 与 `childAgentConfig` 各写一行 `members: undefined` 把它
 * 清掉，不清就当场死锁（在飞名单里恰恰有它自己）。两行纪律，各在一个包里。
 *
 * 现在配置里放的是**按会话索引的池子**，而成员与子代理各跑在自己的会话上
 * （`memberSessionIdOf` / `childSessionIdOf`）。取到的必然是一份空名册——空名册的
 * `waitFor()` 与 `claimSettled()` 都立刻返回，行为与"没装"逐字相同。
 *
 * 变异检验逼出来的：把 `pool.of(run.session.sessionId)` 换成 `pool.of('shared')`
 * （即"不按会话取"），全包 217 条一条都不红。判据因此落在**这条性质本身**：
 * 同一个池子、团长那条会话上有人在飞时，另一条会话上的运行 `settle()` 立刻返回。
 */
describe('在飞名册按会话索引，派生运行因此拿到空名册', () => {
  it('名册按本次运行所在的那条会话取——问的是哪个键，就是这条性质本身', async () => {
    const real = createMemberRegistryPool();
    const asked: string[] = [];
    // 记下**问了哪个键**。行为断言杀不死"永远问同一个键"那个变异体：那时两边取到的
    // 都是同一份空名册，而空名册本来就不挡人——两条断言全绿，性质却已经没了。
    const pool = {
      of: (sessionId: string) => {
        asked.push(sessionId);
        return real.of(sessionId);
      },
      cancel: () => [],
      drop: () => undefined,
    };
    // 团长那条会话上派了一个人出去，且**没有**收场。
    real.of('leader-session').begin({ workId: 'w1', member: '撰稿' });

    const installed = teamAgentExtension()({
      run: { session: { sessionId: 'leader-session--member-x.w1' } },
      config: {
        extensions: {
          [TEAM_CONFIG_KEY]: {
            actor: { team: 'delivery', role: 'member', member: '撰稿' },
            config: TEAM,
            members: pool,
          },
        },
      },
    } as never);

    // 防空头支票：这条扩展**确实装上了**（不装的话下面那几句恒真）。
    expect(installed).not.toBeUndefined();
    // **它问的是这次运行自己那条会话**，不是某个固定的键。
    expect(asked).toEqual(['leader-session--member-x.w1']);
    // 空名册：认领源交空表、收场立刻返回。团长那一份仍然挂着 `w1`。
    await expect(installed?.settle?.()).resolves.toBeUndefined();
    expect(await installed?.claim?.(async () => [])()).toEqual([]);
    expect(
      pool
        .of('leader-session')
        .inFlight()
        .map((one) => one.workId),
    ).toEqual(['w1']);
  });

  /**
   * **反向对照**：同一条会话上的运行**会**被挡住。
   *
   * 没有这一条，上面那条在"`settle` 压根不等人"时也成立——而那正是本 change 第一刀
   * 要修的 bug 的反面（收场条件必须是「模型说完了**且**派出去的人都回来了」）。
   */
  it('同一条会话上的运行会等在那儿，直到那个人落终态', async () => {
    const pool = createMemberRegistryPool();
    const ticket = pool.of('leader-session').begin({ workId: 'w1', member: '撰稿' });
    const installed = teamAgentExtension()({
      run: { session: { sessionId: 'leader-session' } },
      config: {
        extensions: {
          [TEAM_CONFIG_KEY]: {
            actor: { team: 'delivery', role: 'leader' },
            config: TEAM,
            members: pool,
          },
        },
      },
    } as never);

    let settled = false;
    const waiting = installed?.settle?.().then(() => {
      settled = true;
    });
    // 微任务跑完仍未收场：判据不含任何时间假设。
    await Promise.resolve();
    expect(settled).toBe(false);

    ticket.settle({ status: 'completed' });
    await waiting;
    expect(settled).toBe(true);
  });
});
