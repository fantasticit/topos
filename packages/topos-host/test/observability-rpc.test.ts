/**
 * 控制面的三个可观测性方法（`topos-observability` tasks §8）。
 *
 * 折叠本身是 core 的纯函数，已经有自己的用例。这里守的是**宿主这一层独有的那几件事**：
 * 遍历怎么做的、跨会话怎么折的、子会话读没读进来。它们一条都不在 core 的射程里。
 */
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { openSessionLog, SYSTEM_CONFIG_KEY } from '@topos/core';
import type { SessionEvent } from '@topos/core';
import type { RunDetail, SessionStats } from '@topos/core/observability';
import type { DoctorFacts } from '@topos/doctor';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { doctorCheck } from '@/doctor-check.js';
import type { ToposHost } from '@/host.js';
import type { JsonRpcResponse } from '@/types.js';

import { openWorkspace, provisionModel, SAMPLE_PROFILE, withHost } from './support.js';

const HOUR = 3_600_000;

interface StatsOverview {
  readonly workspaces: number;
  readonly conversations: number;
  readonly stats: SessionStats;
  readonly unreadable: readonly { readonly workspaceId: string; readonly sessionId?: string }[];
}

/** 取成功结果。**失败时直接把错误亮出来**，别让断言变成一句 undefined 对不上。 */
function resultOf<T>(response: JsonRpcResponse): T {
  if (!('result' in response)) {
    throw new Error(`RPC 失败：${JSON.stringify(response)}`);
  }
  return response.result as T;
}

function usageOf(input: number, output: number) {
  return {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 1,
    wallMs: 1,
  };
}

/** 一次完整的运行：开头 `run.model`、中间两条轮次留痕与一次工具调用、收尾 `run.settled`。 */
function runEvents(runId: string, startedAt: number, usage: ReturnType<typeof usageOf>) {
  return [
    { type: 'run.model', runId, model: 'demo', profileId: 'p1' },
    {
      type: 'session.notice',
      level: 'info',
      message: '起',
      code: 'topos.turn.started',
      at: startedAt,
    },
    { type: 'user.message', text: '干活' },
    {
      type: 'assistant.message',
      text: '好',
      toolCalls: [{ callId: `${runId}-c1`, name: 'Read' }],
    },
    { type: 'tool.result', callId: `${runId}-c1`, name: 'Read', output: 'ok' },
    {
      type: 'session.notice',
      level: 'info',
      message: '收',
      code: 'topos.turn.ended',
      at: startedAt + 1_000,
    },
    { type: 'run.settled', runId, status: 'ok', usage, steps: 1 },
  ] as const satisfies readonly SessionEvent[];
}

async function writeSession(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  events: readonly SessionEvent[],
): Promise<void> {
  const workspace = await host.workspaceOf(workspaceId);
  await openSessionLog({ store: workspace.events, sessionId }).append(events);
}

describe('stats.overview', () => {
  /**
   * **跨会话必须逐个折再合并，不能把事件拼成一个数组喂 `foldStats`。**
   *
   * `foldStats` 折的是一个会话（`sessions` 因此是 0 或 1）。拼起来喂进去的话
   * 「最长单次时长」会把好几次连成一段——而那个数字看着完全正常，没有任何东西
   * 会报错。这条用例把两次会话隔开整整一小时，正是为了让拼接版本给出的
   * `longestSessionMs` 与真值差三个数量级。
   */
  it('两个工作区各自的会话逐个折起来，最长单次时长不被跨会话连成一段', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await openWorkspace(host, 'w2');
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(10, 1)));
      await writeSession(host, 'w1', 's2', runEvents('r2', HOUR, usageOf(20, 2)));
      await writeSession(host, 'w2', 's3', runEvents('r3', 2 * HOUR, usageOf(30, 3)));

      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'stats.overview',
      });

      const overview = resultOf<StatsOverview>(response);
      expect({
        workspaces: overview.workspaces,
        conversations: overview.conversations,
        sessions: overview.stats.sessions,
        turns: overview.stats.turns,
        inputTokens: overview.stats.tokens.inputTokens,
        runs: overview.stats.tokens.runs,
        readCalls: overview.stats.tools.Read,
        // 三次会话各自 1 秒；拼成一个数组喂进去会变成 2 小时 + 1 秒。
        longestSessionMs: overview.stats.longestSessionMs,
      }).toEqual({
        workspaces: 2,
        conversations: 3,
        sessions: 3,
        turns: 3,
        inputTokens: 60,
        runs: 3,
        readCalls: 3,
        longestSessionMs: 1_000,
      });
    });
  });
});

/**
 * 把一份已经落好的会话日志弄坏：往分片末尾追一行解析不了的东西。
 *
 * 这是**真实的损坏形态**——JSONL 是按行追加的，断电 / 磁盘满 / 进程被杀都会在末尾
 * 留下半行。分片名不在这里抄字面量，问布局要（与 `listSessionIds` 同源）。
 */
async function corruptSession(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  const segment = host.process.layout.session(host.userId, workspaceId, sessionId).eventsSegment(0);
  await appendFile(segment, '{ 这不是 JSON\n');
}

/**
 * 造一个**打不开的工作区**：只有一份坏掉的清单，没有别的。
 *
 * 不能拿 `openWorkspace` 建完再弄坏它——`workspaceOf` 带缓存，建的那一次已经把
 * 好的上下文塞进去了，后面再怎么改盘上的字节都读不到。
 */
async function plantBrokenWorkspace(host: ToposHost, workspaceId: string): Promise<void> {
  const manifest = host.process.layout.workspace(host.userId, workspaceId).manifest;
  await mkdir(path.dirname(manifest), { recursive: true });
  await writeFile(manifest, '{ 这也不是 JSON');
}

/**
 * **一份日志没读出来，用户得看得见。**
 *
 * 「一个坏掉的会话不该让整份统计消失」这条政策是对的，但它此前没有第二条路：
 * `readSessionRecords` 的裸 `catch` 回空数组，于是 `foldStats([])` 报 `sessions: 0`，
 * 而 `conversations` 是**先按 sessionId 数的**、根本没读日志。用户看到的是
 * 「对话次数 16 / 会话总数 9」，而资料页的说明文字正好会告诉他这两个数字本来就
 * 该不等（一个含派生一个不含）——真正的数据缺失被一句合理的解释盖住了。
 *
 * 判据落在**结构化的字段**上（`RUN_INSPECT_ISSUES` 同一条规矩：报码不报文案），
 * 措辞留给 app。
 */
describe('stats.overview 的静默缺失', () => {
  it('读不出来的那份日志被记名报出来，而不是当成一个空会话折进去', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(10, 1)));
      await writeSession(host, 'w1', 's2', runEvents('r2', HOUR, usageOf(20, 2)));
      await corruptSession(host, 'w1', 's2');

      const overview = resultOf<StatsOverview>(
        await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'stats.overview' }),
      );

      expect({
        // 日志在盘上、对话真的发生过，所以它照样算一次对话。
        conversations: overview.conversations,
        // 但它的 token 一个都没折进来，这件事必须说得出口。
        sessions: overview.stats.sessions,
        inputTokens: overview.stats.tokens.inputTokens,
        unreadable: overview.unreadable,
      }).toEqual({
        conversations: 2,
        sessions: 1,
        inputTokens: 10,
        unreadable: [{ workspaceId: 'w1', sessionId: 's2' }],
      });
    });
  });

  it('整个打不开的工作区也报出来——它底下有几个会话根本无从知道', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(10, 1)));
      await plantBrokenWorkspace(host, '坏掉的');

      const overview = resultOf<StatsOverview>(
        await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'stats.overview' }),
      );

      expect({
        workspaces: overview.workspaces,
        // 只占一条，且**没有 `sessionId`**——那正是"底下有几个会话无从知道"的表达。
        unreadable: overview.unreadable,
      }).toEqual({
        workspaces: 2,
        unreadable: [{ workspaceId: '坏掉的' }],
      });
    });
  });

  it('全都读得出来时清单是空的——不许让界面无缘无故挂一行告警', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(10, 1)));

      const overview = resultOf<StatsOverview>(
        await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'stats.overview' }),
      );

      expect(overview.unreadable).toEqual([]);
    });
  });
});

const WORKSPACES = 3;
const SESSIONS_PER_WORKSPACE = 100;
const SCALE_SESSIONS = WORKSPACES * SESSIONS_PER_WORKSPACE;

/**
 * 数量级上限。实测（本机 darwin/arm64）：单独跑本包 75~220ms，根目录六包并行
 * `pnpm test` 下 **880ms 与 1228ms**（两次独立观测）。
 *
 * 定在并行实测值的八到十一倍上。够宽，慢机器与被别的包挤住的进程都碰不到；
 * 也够窄，一次真正的超线性退化（n=300 时 O(n²) 是二十秒量级）一定碰得到。
 */
const CEILING_MS = 10_000;

/** 造一份"量级明显更大"的日志：三个工作区、每个一百个会话、每个会话七条事件。 */
async function writeScaleLogs(host: ToposHost): Promise<void> {
  for (let w = 0; w < WORKSPACES; w += 1) {
    const workspaceId = `scale${w}`;
    await openWorkspace(host, workspaceId);
    for (let s = 0; s < SESSIONS_PER_WORKSPACE; s += 1) {
      await writeSession(
        host,
        workspaceId,
        `s${w}-${s}`,
        runEvents(`r${w}-${s}`, s * HOUR, usageOf(3, 1)),
      );
    }
  }
}

/**
 * 把实例上的 `workspaceOf` 换成一层计数壳。
 *
 * **换的是实例上那一个，不动原型**，别的用例不受影响。它是遍历真正的收口：
 * `listAllSessions` 每个工作区问一次，`readSessionRecords` 每个会话问一次——
 * 于是"问了几次"就是"读了几份日志 + 扫了几个工作区"的忠实代理。
 *
 * 同时记下**拿回来的是不是同一个上下文对象**：`workspaceOf` 是带缓存的，缓存塌了
 * 就意味着每个会话重开一次工作区（装配提示词来源、三层资产 overlay），而那件事
 * 在墙钟上只是"慢一点"，在这里是 300 个不同的对象。
 */
function countWorkspaceOf(host: ToposHost): {
  readonly queries: readonly string[];
  readonly contexts: ReadonlySet<unknown>;
} {
  const queries: string[] = [];
  const contexts = new Set<unknown>();
  const real = host.workspaceOf.bind(host);
  host.workspaceOf = async (workspaceId: string) => {
    queries.push(workspaceId);
    const workspace = await real(workspaceId);
    contexts.add(workspace);
    return workspace;
  };
  return { queries, contexts };
}

/**
 * 规模用例（design D7）。
 *
 * 不建缓存是刻意的（YAGNI，且缓存是第二份真相，要处理失效）。但"现在够快"不能靠
 * 感觉留着——**等用户点开页面转圈才发现就晚了**。
 *
 * ## 为什么主判据是操作次数，不是墙钟
 *
 * 墙钟这一层在并行环境里注定不稳：本机单独跑 75ms，根目录 `pnpm test` 六包并行下
 * 实测 1228ms——**差十六倍，任何"留几倍冗余"的预算都吃不住**。本仓为同一个病付过
 * 一次学费（`topos-team-runtime/handoff.md` 里 app 的 `testTimeout` 从 5s 抬到 20s，
 * 而那份 handoff 自己写着「没治本」）。
 *
 * 而这条用例真正要防的东西是**操作次数**：多一趟全扫、每个会话重开一次工作区。
 * 次数是确定性的，并行不影响它，且**比墙钟更有区分力**——把全扫从一趟改成两趟，
 * 墙钟只是 75ms 变 150ms（照样在任何合理预算内），次数会立刻红。
 */
describe('stats.overview 的规模', () => {
  it('三百个会话只全扫一趟，每个工作区只开一次上下文', async () => {
    await withHost(async (host) => {
      await writeScaleLogs(host);
      const counted = countWorkspaceOf(host);

      const overview = resultOf<StatsOverview>(
        await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'stats.overview' }),
      );

      // 先钉住"它真的把三百份都折了"，否则次数可以靠少扫几个会话来满足。
      expect([overview.stats.sessions, overview.stats.tokens.runs]).toEqual([
        SCALE_SESSIONS,
        SCALE_SESSIONS,
      ]);
      /*
       * 恰好 303 = 列会话时每个工作区一次（3）+ 读日志时每个会话一次（300）。
       *
       * **写成精确相等，不是上界**：上界放得过一趟全扫（600 仍"小于某个大数"），
       * 而精确相等两个方向都咬得住——多一趟全扫变 603，改成每个会话自己开一份
       * 工作区上下文（绕开这个收口）则掉到 3。真做了让它变少的重构，是应当**有意
       * 改掉这个数字**的那种改动，不是顺手放宽它。
       */
      expect(counted.queries.length).toBe(WORKSPACES + SCALE_SESSIONS);
      // 缓存塌掉时这里是 300：每个会话重开一次工作区，而那在墙钟上只是"慢一点"。
      expect(counted.contexts.size).toBe(WORKSPACES);
    });
  });

  /**
   * 墙钟那一条**留着，但只挡数量级**。
   *
   * 它守的是次数判据看不见的那一类退化：操作次数一条没变，而折叠本身变成超线性
   * （例如合并时对越滚越大的日历重算一遍连续天数）。那种退化在计数上完全隐形，
   * 却正是 D7 那句"点开页面转圈"的字面情形。
   *
   * 它**不守**"慢了一两倍"——上限按并行下实测值（1228ms）的八倍设，为的是它在
   * 争 CPU 的环境里也不会假红。一条会假红的门禁比没有门禁更糟：人会学会忽略它。
   * 真正的门禁是上面那条计数。
   *
   * 这是**测量耗时**，不是"睡 N 毫秒然后断言"，不违反"禁止固定墙钟 sleep"。
   */
  it('三百个会话的折叠不出现数量级劣化', async () => {
    await withHost(async (host) => {
      await writeScaleLogs(host);

      const startedAt = performance.now();
      const overview = resultOf<StatsOverview>(
        await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'stats.overview' }),
      );
      const elapsedMs = performance.now() - startedAt;

      expect([overview.stats.sessions, overview.stats.tokens.runs]).toEqual([
        SCALE_SESSIONS,
        SCALE_SESSIONS,
      ]);
      expect(
        elapsedMs,
        `折叠耗时 ${elapsedMs.toFixed(0)}ms，上限 ${CEILING_MS}ms（单独跑基线 75ms）`,
      ).toBeLessThan(CEILING_MS);
    });
  });
});

describe('doctor.check', () => {
  /**
   * 三组事实都要**结构化**地回出来：档位、缺项、技能清单。
   *
   * 沙箱那一档报的是**运行时实际要求的那一个**（`HOST_REQUIRED_ENFORCEMENT`），
   * 不是这里另写一个字面量——自检说达标而运行时按另一档装工具，是最能误导人的
   * 那种不一致，且没有任何东西会报错。
   */
  it('没配模型时端点缺项逐项报出来，插件诊断与沙箱档位照样有结论', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);

      const facts = resultOf<DoctorFacts>(
        await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'doctor.check' }),
      );

      expect({
        configured: facts.endpoint.configured,
        missing: [...facts.endpoint.missing],
        // 没配全时**一个请求都不发**，所以连通性是"不知道"，不是 false。
        reachable: facts.endpoint.reachable,
        endpointSources: facts.endpoint.sources.baseUrl,
        workspaceSource: facts.endpoint.sources.workspaceId,
        required: facts.sandbox.required,
        diagnosticCount: facts.diagnostics.length,
        diagnosticsHaveStatus: facts.diagnostics.every((item) => item.status.length > 0),
      }).toEqual({
        configured: false,
        // 凭据不进这张单子：本地端点不校验它，缺它不算「这台机器跑不了模型」。
        missing: ['baseUrl', 'model'],
        reachable: undefined,
        endpointSources: 'default',
        workspaceSource: 'file',
        required: 'partial',
        diagnosticCount: 0,
        diagnosticsHaveStatus: true,
      });
    });
  });

  /**
   * **设置解析是宿主的活，而桌面这边解析的是 `config.json` 的模型档案。**
   *
   * 拿命令行那套（环境变量 + `cli/config.json`）来解释桌面的配置，会给出一份看着
   * 正常、内容却答非所问的报告：用户在界面上配好了模型，自检却说"未配置"。
   * 判据落在**探针真的收到了档案里那个地址**上，而不是"有没有调过探针"。
   */
  it('端点地址取自模型档案，探到的就是档案里那一个', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      const probed: string[] = [];

      const facts = await doctorCheck(host, {
        probeEndpoint: async (baseUrl) => {
          probed.push(baseUrl);
          return { ok: true, detail: 'HTTP 200' };
        },
      });

      expect({
        probed,
        configured: facts.endpoint.configured,
        missing: [...facts.endpoint.missing],
        reachable: facts.endpoint.reachable,
        source: facts.endpoint.sources.model,
      }).toEqual({
        probed: [SAMPLE_PROFILE.baseUrl],
        configured: true,
        missing: [],
        reachable: true,
        source: 'file',
      });
    });
  });

  it('Bearer 渠道只缺密钥时不把已配置的端点和模型一并报成缺失', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.process.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 2,
          workspaces: [],
          models: {
            currentId: 'p1',
            bindings: {},
            channels: [
              {
                id: 'c1',
                displayName: '需要认证的渠道',
                protocol: 'openai-compatible',
                baseUrl: 'https://api.openai.com/v1',
                auth: 'bearer',
              },
            ],
            profiles: [
              {
                id: 'p1',
                channelId: 'c1',
                displayName: '默认配置',
                remoteModelId: 'chat-model',
                purpose: 'chat',
                inputModalities: ['text'],
                outputModalities: ['text'],
                defaults: { purpose: 'chat' },
                fillUsage: [],
              },
            ],
            channelSecrets: {},
          },
        }),
      );

      const facts = await doctorCheck(host, {
        probeEndpoint: async () => ({ ok: true, detail: '不应调用' }),
      });

      expect(facts.endpoint.configured).toBe(false);
      expect([...facts.endpoint.missing]).toEqual(['apiKey']);
      expect(facts.endpoint.sources.baseUrl).toBe('file');
      expect(facts.endpoint.sources.model).toBe('file');
      expect(facts.endpoint.sources.apiKey).toBe('default');
    });
  });
});

describe('run.inspect', () => {
  /**
   * **子会话的日志由宿主读进来，否则「含派出去的」那个数字是假的**（design D4）。
   *
   * 派了子代理的那一轮，大头全在子会话里；`inspectRun` 不碰 IO，所以「把
   * `--sub-` / `--member-` 那些日志找出来读上」是这一层非做不可的活。递归也要做：
   * 子代理自己又派出去的那一层同样烧了 token。
   */
  it('递归汇总子代理与成员的 token，自己烧的与含派出去的分开给', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const parent = [
        ...runEvents('r1', 0, usageOf(100, 10)).slice(0, -1),
        {
          type: 'subagent.report',
          text: '做完了',
          subagentId: 'a1',
          status: 'completed',
          expert: 'researcher',
        },
        { type: 'run.settled', runId: 'r1', status: 'ok', usage: usageOf(100, 10), steps: 2 },
      ] as const satisfies readonly SessionEvent[];
      await writeSession(host, 'w1', 's1', parent);
      await writeSession(host, 'w1', 's1--sub-a1', runEvents('r2', 0, usageOf(200, 20)));
      await writeSession(host, 'w1', 's1--sub-a1--sub-a2', runEvents('r3', 0, usageOf(400, 40)));
      await writeSession(host, 'w1', 's1--member-writer.k1', runEvents('r4', 0, usageOf(800, 80)));
      /*
       * **成员自己又派了个子代理。** 这一条不是凑数：孙子辈挂在成员底下时，父日志里
       * 没有任何东西指向它（成员那一路本来就只能按调用方担保归属），于是 core 那边
       * 的「声明了 `subagentId` 就必须被报告过」这道过滤**够不着它**。
       *
       * 换句话说，「只认直接孩子」这条判定在别的形状上都被 core 顺手兜住了，只有
       * 这一条能真的把它测出来：判定一松，这 1600 会既算进成员那一支、又平铺成
       * `s1` 的孩子算第二遍。
       */
      await writeSession(
        host,
        'w1',
        's1--member-writer.k1--sub-a3',
        runEvents('r5', 0, usageOf(1_600, 160)),
      );

      const detail = resultOf<RunDetail>(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'run.inspect',
          params: { sessionId: 's1', runId: 'r1' },
        }),
      );

      expect({
        ownInput: detail.ownTokens?.inputTokens,
        // 100 + (200 + 400) + (800 + 1600)：孙子辈与成员都算进来，少读一层就少一截。
        totalInput: detail.totalTokens?.inputTokens,
        childIds: detail.children.map((child) => child.sessionId).sort(),
        // 报告里点了 `a1`，所以那一支是**精确**归属；成员那一路父日志里没有链接。
        attributions: detail.children.map((child) => child.attribution).sort(),
        // 孙子辈挂在各自的父亲底下，不是平铺成 `s1` 的孩子——平铺会让它被汇总两次。
        grandchildren: detail.children
          .flatMap((child) => child.children.map((one) => one.sessionId))
          .sort(),
        subTotal: detail.children.find((child) => child.subagentId === 'a1')?.totalTokens
          ?.inputTokens,
        toolNames: detail.toolCalls.map((call) => call.name),
        turns: detail.turns,
        warnings: detail.warnings.map((warning) => warning.issue),
      }).toEqual({
        ownInput: 100,
        totalInput: 3_100,
        childIds: ['s1--member-writer.k1', 's1--sub-a1'],
        attributions: ['caller', 'report'],
        grandchildren: ['s1--member-writer.k1--sub-a3', 's1--sub-a1--sub-a2'],
        subTotal: 600,
        toolNames: ['Read'],
        turns: 1,
        warnings: [],
      });
    });
  });

  /**
   * **「日志坏了」不是「没有这次运行」。**
   *
   * `runInspect` 此前走 `readSessionRecords` 那条吞错的路：读失败 → `[]` →
   * `inspectRun` 必然回 `undefined` → 抛出「会话 s-xxx 的日志里没有运行 r-xxx」。
   * 日志明明在盘上、明明有这次运行，只是有一行解析不了，而那句话把用户指向
   * 「台账记错了 / 客户端有 bug」——第三件事落进了第一件的说法里。
   *
   * 「一个坏会话不该让整份统计消失」这条理由在这条路上**不适用**：用户点的就是
   * 这一条会话，没有别的会话会被连坐。`runInspect` 本来就已经在读日志之外单独调了
   * `workspaceOf`，工作区打不开时是真抛的——只差把日志读失败也放出来。
   *
   * 判据是**否定式**的：不看抛出的是哪个码，只钉死它**不是** `RUN_NOT_FOUND`。
   * 正面钉住某个具体错误码等于把 `@topos/core` 的存储错误分类抄进宿主的用例里。
   */
  it('日志坏了时抛的不是「没有这次运行」——那是三件事里的另一件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(1, 1)));
      await corruptSession(host, 'w1', 's1');

      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'run.inspect',
        params: { sessionId: 's1', runId: 'r1' },
      });

      expect('error' in response).toBe(true);
      expect('error' in response ? response.error.data : undefined).not.toEqual({
        code: 'RUN_NOT_FOUND',
      });
    });
  });

  it('日志里没有那个 runId 时报错，而不是回一份全零的明细', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(1, 1)));

      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'run.inspect',
        params: { sessionId: 's1', runId: 'nope' },
      });

      expect('error' in response ? response.error.data : undefined).toEqual({
        code: 'RUN_NOT_FOUND',
      });
    });
  });
});
