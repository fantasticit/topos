/**
 * **随仓预制的专家团，在真机上跑起来是什么样。**（`topos-expert-market` 口子 ⑭ 的了结）
 *
 * 这是这一刀的判据用例，钉两件事，两件都必须落在**模型真的收到了什么**上：
 *
 *  1. **主理人的正文真的进了系统提示词。** 新形态里团章就是主理人那份 md 的正文
 *     （对着实物定的：`product-strategy-team/agents/product-director.md` 开头是
 *     「# 产品战略团队 - 主理人」+ 成员表 + 「团队协作机制（铁律）」+ SOP）。
 *  2. **成员真的派得出去。** 清单 `teamInfo.memberAgents` 里那几位既是
 *     `TeamConfig.members`（编排权与 `work_create` 认的名字），又是
 *     `expertPackageSource` 贡献的专家（`resolveExpert` 取得到的那一份）。
 *     两边分家的现象是「派了一个不存在的成员」或「派出去跑不起来」。
 *
 * ## 为什么这条不能拆成两条单元用例
 *
 * 中间隔着六段，而**任何一段断掉的现象都一样且不报错**：
 *
 *  1. `builtinExpertPackages` 读出这个包；
 *  2. `expertPackageTeams` 只收 `expertType: team` 的那些，翻成 `TeamConfig`；
 *  3. `teamSourceOf` 把它叠在 `<ws>/teams/` 下面；
 *  4. 团队插件的运行贡献按会话上那个召唤引用（`{ provider: 'expert-package', id }`）取出来；
 *  5. Team 运行附件投影 `{{teamCharter}}` → `68-team.md` → 渲染进系统提示词；
 *  6. Team 经 Work 执行槽原子贡献成员分支与执行体，`createMemberStarter` 真的起一次运行。
 *
 * 断在任何一处，用户看到的都是「选了团队但它没照团队的方式干活」——那句话本仓已经
 * 因为团章零消费者听过一次（`plugin-team/src/prompt.ts` 的文件头）。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { DEFAULT_OUTPUT_DIRNAME } from '@topos/plugin-artifact';
import artifactPlugin from '@test-plugin/artifact';
import { applyWorkOperation, createWorkStore, workRootOf } from '@topos/plugin-work';
import workPlugin from '@test-plugin/work';
import teamPlugin from '@test-plugin/team';
import { MEMBER_STARTED_FRAME } from '@topos/plugin-team';
import { writeSessionSummon } from '@/session-summon.js';

import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';
import { OFFICIAL_PLUGIN_CATALOG } from '../../fixtures/official-plugin-catalog.js';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';

/** 本用例要官方插件的真实清单：缺省目录换成桌面发行策略选中的那一份。 */
const withHost: typeof platformWithHost = (run, options = {}) =>
  platformWithHost(run, { pluginCatalog: OFFICIAL_PLUGIN_CATALOG, ...options });

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 随仓预制的专家团，**新格式**：清单 + `agents/*.md`，没有任何 `TEAM.md`。 */
const TEAM = 'product-strategy-team';
/**
 * 主理人 `product-director.md` 正文里的一句。**取正文不取 frontmatter**。
 *
 * 取的是「严禁行为」那一条而不是机制段：机制段讲的是"怎么派活"，会随运行时的机制演进
 * 一起改（`topos-expert-asset-audit` 那一轮就整段换过），拿它当锚等于让这条用例跟着
 * 无关的改动一起红。这一句说的是这个团自己的规矩，与派活机制无关。
 */
const CHARTER_LINE = '禁止让成员互相直连通信，所有跨成员信息流必须经主理人中转';
/** 清单 `teamInfo.memberAgents` 点名的一位。成员名与专家名在新形态里是同一个。 */
const MEMBER = 'requirement-analyst';
/** 成员那一轮真的交付出去的那份东西。**落盘之后要能在交付目录里读到它。** */
const MEMBER_ARTIFACT = 'member-report.md';
const MEMBER_ARTIFACT_BODY = '# 需求要点\n这份是成员自己交付的，不是塞进回答里的。';
const FORBIDDEN_SIBLING = 'member-escaped.txt';

/**
 * 团长这一轮：建一条指派给成员的项，推进到进行中，然后收工。
 *
 * **走真的 `work_create` / `work_update`**，不直接写存储：要验的正是"模型这么填的
 * 时候，那个成员真的跑起来"。直接写存储证明不了这条路对模型可达。
 */
function dispatchesToMember(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let memberTurns = 0;
  const steps = [
    {
      name: 'work_create',
      input: { id: 'w1', title: '写一份 PRD', assignee: 'member', member: MEMBER },
    },
    { name: 'work_update', input: { id: 'w1', status: 'in_progress' } },
  ];
  return {
    id: 'prebuilt-team',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const index = requests.length;
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(index)}` };
      /*
       * **成员那一轮真的交付一次。**
       *
       * 认成员靠"工具表里没有 `work_create`"（成员的工具面按专家白名单裁，这个包的成员
       * 白名单里没有工作项工具，而团长一定有），不按请求序号——团长的轮数一改，按序号数
       * 的判据就废了。从前靠的是 `team_start`，而带着团队的团长现在也没有管理面了。
       *
       * 它必须**真的落盘**：断言 `policy` 或工具名表都只覆盖这条链的一段，而"只读的成员
       * 交得出产出"要三样同时成立才行——工具在它手里、落点在可写根里、闸放行。
       * 少任何一样，下面那条断言就看不到文件。
       */
      const memberTurn = !(request.tools ?? []).some((tool) => tool.name === 'work_create');
      if (memberTurn) {
        memberTurns += 1;
        if (memberTurns === 1) {
          yield { type: 'tool_call_start', callId: `p${String(index)}`, name: 'artifact_publish' };
          yield {
            type: 'tool_call_input_delta',
            callId: `p${String(index)}`,
            partialJson: JSON.stringify({ name: MEMBER_ARTIFACT, contents: MEMBER_ARTIFACT_BODY }),
          };
          yield { type: 'tool_call_end', callId: `p${String(index)}` };
          yield { type: 'stop', reason: 'tool_use' };
        } else if (memberTurns === 2) {
          yield { type: 'tool_call_start', callId: `b${String(index)}`, name: 'Bash' };
          yield {
            type: 'tool_call_input_delta',
            callId: `b${String(index)}`,
            partialJson: JSON.stringify({
              command: `printf '不该写出来' > ${FORBIDDEN_SIBLING}`,
            }),
          };
          yield { type: 'tool_call_end', callId: `b${String(index)}` };
          yield { type: 'stop', reason: 'tool_use' };
        } else {
          yield { type: 'text_delta', text: '报告已交付' };
          yield { type: 'stop', reason: 'end_turn' };
        }
        yield { type: 'usage', usage: USAGE };
        return;
      }
      const step = steps[index];
      if (step === undefined) {
        yield { type: 'text_delta', text: '交给析客了' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        yield { type: 'tool_call_start', callId: `c${String(index)}`, name: step.name };
        yield {
          type: 'tool_call_input_delta',
          callId: `c${String(index)}`,
          partialJson: JSON.stringify(step.input),
        };
        yield { type: 'tool_call_end', callId: `c${String(index)}` };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function systemTextOf(request: TransportRequest): string {
  const system = request.messages.find((message) => message.role === 'system');
  return system === undefined ? '' : JSON.stringify(system);
}

const TERMINAL = new Set(['done', 'failed', 'cancelled']);

async function waitIdle(host: {
  onEnvelope: (fn: (envelope: unknown) => void) => () => void;
}): Promise<void> {
  await new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      const one = envelope as { type?: string; phase?: string };
      if (one.type === 'status' && one.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
}

/** 轮询到条件成立。**不睡固定时长**：那在慢机器上是 flaky、在快机器上是白等。 */
async function until<T>(probe: () => Promise<T | undefined>, budgetMs = 30_000): Promise<T> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('等到超时：条件一直没成立');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

interface Outcome {
  readonly requests: readonly TransportRequest[];
  readonly members: readonly string[];
  readonly status: string;
  /** 成员交付出去的那份东西的正文。**在夹具清理之前读的**。 */
  readonly published: string;
  readonly escaped: boolean;
}

/**
 * 跑一轮，带着 `product-strategy-team`。
 *
 * 团队从环境变量点名（`readSessionSummon` 的初始值那一档）——**它走的是与用户在界面上
 * 选一个团队完全同一条装配路**，只是不必先造一次控制面往返。
 */
async function runWithTeam(): Promise<Outcome> {
  const transport = dispatchesToMember();
  const pluginContributions = await contributionsOf([
    { id: '@topos/plugin-artifact', module: artifactPlugin },
    { id: '@topos/plugin-work', module: workPlugin },
    { id: '@topos/plugin-team', module: teamPlugin },
  ]);
  const started: string[] = [];
  let status = '';
  let workspaceRoot = '';
  let published = '';
  let escaped = false;
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      workspaceRoot = workspace.scope.root;
      const listener = (envelope: unknown): void => {
        const one = envelope as {
          type?: string;
          frame?: { event?: { type?: string; member?: string } };
        };
        // 宿主信封里是线上原形（`{ type: <命名空间类型>, ...载荷 }`）。
        if (one.type === 'frame' && one.frame?.event?.type === MEMBER_STARTED_FRAME) {
          started.push(one.frame.event.member ?? '');
        }
      };
      host.onEnvelope(listener);
      await host.createSession('s-team', 'w1');
      await writeSessionSummon(workspace, 's-team', { provider: 'expert-package', id: TEAM });
      // 帧只发给**订阅了这条会话**的监听器；只 `onEnvelope` 拿得到状态、拿不到帧。
      host.attach(listener, 's-team', 0);
      await host.submit('s-team', '给这个功能写一份 PRD', 'workspace-write');
      await waitIdle(host);
      // 成员跑在自己那条会话上，团长收场不代表它收场——判据落在树上那条项的终态。
      /*
       * **必须读装配点用的那一份**：工作项落在 `<ws>/work` 那条流上，不是会话流
       * （`composition/tools.ts` 的 `createWorkStoreFor`）。读错一份的现象是
       * "树上什么都没有"，而那与"活根本没派出去"不可分辨。
       */
      const events = workspace.process.storage.createEventStore(workRootOf(workspace.scope.dir));
      const store = createWorkStore({
        session: { sessionId: 's-team', streamId: 'session-s-team', store: events },
        workspaceStore: events,
        applyOperation: applyWorkOperation,
      });
      status = await until(async () => {
        const found = (await store.load()).find((one) => one.id === 'w1');
        return found !== undefined && TERMINAL.has(found.status) ? found.status : undefined;
      });
      /*
       * **交付物必须在这里读，不能等 `withHost` 返回之后。**
       *
       * 那个夹具收场时会把整个临时目录删掉，于是外面读到的 `existsSync` 恒为假——一条
       * 永远失败的断言测的是清理时机而不是行为。这一条是写这份用例时真踩到的。
       *
       * **不轮询，直接读**：上面那句已经等到工作项落终态，而成员是先跑完工具调用才收场
       * 的，文件此刻必然已经在。用轮询等它反而有害——交付这条链断掉时，每一条用例都会
       * 在这里空等到超时（实测 4 条各 30 秒），而真正的失败信息被埋在超时里。
       * 拿不到就留空串，让那条断言自己说话。
       */
      const at = path.join(workspaceRoot, DEFAULT_OUTPUT_DIRNAME, MEMBER_ARTIFACT);
      published = existsSync(at) ? readFileSync(at, 'utf8') : '';
      escaped = existsSync(path.join(workspaceRoot, FORBIDDEN_SIBLING));
    },
    { transport, pluginContributions },
  );
  return { requests: transport.requests, members: started, status, published, escaped };
}

describe('随仓预制的专家团（新格式：清单 + agents/*.md，没有 TEAM.md）', () => {
  it('主理人那份 md 的正文真的进了团长这一轮的系统提示词', async () => {
    const outcome = await runWithTeam();

    // 第一次请求就该有：团章在装配那一刻渲染，不是跑着跑着才加上的。
    expect(systemTextOf(outcome.requests[0] as TransportRequest)).toContain(CHARTER_LINE);
  });

  /**
   * **成员手里得有产出的通道。**
   *
   * 实测事故：一队人做调研，两位成员的产出被截断、工作项落 `failed`。根因是成员的工具面
   * 只有只读那一套加黑板读写——一份长报告只有一条路能回来，就是塞进模型的输出，
   * 而那受单次输出上限管，长产出必然在半路断掉。
   *
   * 这条守的是那次修复的**整条接线**，它跨三个包，断在任何一处的现象都一样
   * （成员说"我没有这个工具"，或者调用了却写不进去）：
   *
   *  1. `EXPERT_PACKAGE_DEFAULTS.optionalTools` 里有交付工具；
   *  2. `resolveExpertConfig` 把可选那一栏并进 `toolNames`；
   *  3. `memberAgentConfig` 的白名单裁剪没把它裁掉。
   *
   * **认成员那一轮靠"工具表里没有 `work_create`"**：成员的工具面按专家白名单裁
   * （`memberAgentConfig`），这个包的成员白名单里没有工作项工具，而团长一定有。按请求
   * 序号数第几次是脆的——团长的轮数一改这条就废了。
   */
  /**
   * **只读的成员真的把产出落到了盘上。**
   *
   * 这条与下面那条工具表的断言分工不同，缺一不可：那条守"工具在不在它手里"，这条守
   * **整条链真的通**——工具表、`extraWritableRoots` 的四段接线（`run-wiring` 的两处 +
   * `work-executors` 的转发 + `ensureDerivedWritableRoots` 本身）、以及
   * `guardWritePath` 那道闸。独立评审指出的正是这个缺口：把那四处任意一处删掉，
   * 只断工具名表的用例照样绿，而产物一个字节都落不了。
   *
   * 文件真的出现在交付目录里，才说明**只读的成员交得出东西**——这次修复的全部意义。
   */
  it('只读的成员把产出真的落到了交付目录里', async () => {
    const outcome = await runWithTeam();

    expect(outcome.published).toBe(MEMBER_ARTIFACT_BODY);
    expect(outcome.escaped).toBe(false);
  });

  it('成员手里有交付工具，而写工作区的那两件仍然没有', async () => {
    const outcome = await runWithTeam();

    const memberRequest = outcome.requests.find((request) => {
      const names = (request.tools ?? []).map((tool) => tool.name);
      return names.length > 0 && !names.includes('work_create');
    });

    expect(memberRequest).toBeDefined();
    const memberTools = (memberRequest?.tools ?? []).map((tool) => tool.name);
    // 对照：这确实是一份**被裁过**的工具面，不是团长那份全套。
    expect(memberTools).toContain('blackboard_write');
    expect(memberTools).toContain('artifact_publish');
    /*
     * **反向的那一条同样要断**：这次放开的是"交得出产出"，不是"能改工作区里已有的
     * 东西"。少了它，一次"顺手把成员的工具面换成全套"的改动照样全绿。
     */
    expect(memberTools).not.toContain('Write');
    expect(memberTools).not.toContain('Edit');
  });

  it('清单点名的成员真的派得出去，那条工作项走到了终态', async () => {
    const outcome = await runWithTeam();

    /*
     * 三条缺一不可，各挡一种"看着接上了其实没有"：
     *
     *  - `member.started` 带着**清单里那个 agent 名**——成员名与专家名在新形态里
     *    是同一个，取错一边的现象是「团队里没有名叫 X 的成员」；
     *  - 那条项**落了终态**，也就是执行体真的被叫起来、真的跑完了。停在进行中
     *    正是「派了但没人接」的形状；
     *  - 终态不是 `failed`——`resolveExpert` 取不到这位成员时它会以失败收场，
     *    而那恰恰是「清单贡献的专家」与「团队的成员表」分了家的现象。
     */
    expect(outcome.members).toEqual([MEMBER]);
    expect(outcome.status).toBe('done');
  });

  it('这一切都不依赖任何 TEAM.md——工作区里一份都没有', async () => {
    /*
     * 这条不是重复上面两条：它排除的是"其实是从某份 `TEAM.md` 读来的"这种解释。
     * `<ws>/teams/` 一个文件都没写过，而团队照样召集得起来。
     */
    const outcome = await runWithTeam();

    expect(outcome.requests.length).toBeGreaterThan(1);
    expect(systemTextOf(outcome.requests[0] as TransportRequest)).toContain(CHARTER_LINE);
  });
});
