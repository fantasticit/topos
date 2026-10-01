/**
 * **上下文管理要真的装到运行上。**
 *
 * 上下文那一整块（临近提醒 + 自动压缩）是显式装配的：`extensions` 里不给
 * `topos.context` 即整块不装，而两条策略都要一个 `limitTokens`。
 *
 * ## 这份文件在这一轮里翻了一个面，翻的理由要写下来
 *
 * 从前的规矩是：**上限只能由部署方给，没填就整块不装**——兼容端点既不在请求前告知
 * 窗口，也不随响应回传，所以不猜，也不内置「模型名 → 上限」表。规矩本身没错，
 * 但它推出来的那个默认是错的：**绝大多数用户只填端点、密钥、模型名**，于是绝大多数
 * 装机上这一整块从来没跑过——没有自动压缩、没有提醒、没有任何信号。用户实测报的
 * 「core 里面的 context 没有被接入」，根子就是这一条。
 *
 * 现在的规矩分成两句，缺一不可：
 *
 *  1. **窗口不知道时给一个保守假定值，但只驱动提醒**（`mode: 'notify'`）。
 *     用户至少看得见"快满了"，而历史一个字不动——照着一个猜出来的数去折叠真实对话，
 *     是这块能力能犯的最坏的错。
 *  2. **那个数是猜的，就必须说出来**（`topos.context.limit-assumed`）。一个不带
 *     出处的具体数字比没有数字更坏：它自带可信度，而用户会拿它做减法算余量。
 *
 * 于是"没填窗口 = 一条上下文事件都没有"这条老断言被**故意**反掉了。它当初守着的
 * 那件事（不许凭空猜一个数当事实用）改由 `limitSource` 与那条留痕码守——判据从
 * "有没有这个键"挪到了"这个数说不说得出自己是谁给的"。
 *
 * 判据落在**帧流**上——那是用户真正看得到的那一份。`agentConfig` 里有没有那个
 * 字段不作数：装配对了但事件出口没接上，界面照样什么都看不到。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { CONTEXT_CONFIG_KEY, CONTEXT_LIMIT_ASSUMED_CODE } from '@topos/plugin-context';

import { dispatchControl } from '@/control.js';
import {
  DESKTOP_CONFIG_DIRNAME,
  DESKTOP_CONFIG_FILENAME,
  writeDesktopConfig,
} from '@/desktop-config.js';
import { ToposHost } from '@/host.js';
import { ASSUMED_CONTEXT_WINDOW, contextConfigOf } from '@/run-wiring.js';

import { openWorkspace, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-context', '@topos/plugin-work']),
  );
}, 30_000);

afterAll(async () => {
  await plugins.dispose();
});

type TestHostOptions = NonNullable<Parameters<typeof platformWithHost>[1]>;

function withHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: TestHostOptions = {},
): Promise<T> {
  return platformWithHost(run, {
    ...options,
    pluginCatalog: plugins.host.catalog,
    pluginContributions: plugins.host.registry,
  });
}

const PROFILE = {
  id: 'p1',
  displayName: 'local',
  baseUrl: 'http://127.0.0.1:9',
  model: 'demo',
  fillUsage: [] as readonly string[],
};

async function modelRpc(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  return dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
}

/** 一个不联网的端点：说一句话就收工。 */
function quietTransport(): ModelTransport {
  return {
    id: 'quiet',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

interface SeenEvent {
  readonly type?: string;
  readonly code?: string;
  readonly limitTokens?: number;
  readonly estimatedTokens?: number;
}

/** 帧流里的 agent 事件。**结构化地取**，不对整包 JSON 做子串匹配。 */
function eventsOf(envelopes: readonly unknown[]): readonly SeenEvent[] {
  const seen: SeenEvent[] = [];
  for (const envelope of envelopes) {
    const frame = (envelope as { frame?: { kind?: string; event?: SeenEvent } }).frame;
    if (frame?.kind === 'event' && frame.event !== undefined) {
      seen.push(frame.event);
    }
  }
  return seen;
}

/**
 * 起一次或几次真运行（走 `defaultDriver`），把这个会话的帧流交出来。
 *
 * `contextWindow` 给 `undefined` 就是「档案里没配过」——那正是今天所有既有档案的
 * 形态，也是这批用例里最要紧的那一支。
 *
 * `texts` 给多句就**依次跑完多轮**（上一轮 `idle` 了才发下一句）。
 *
 * **这一档当初是为了绕开一个缺陷才有的，那个缺陷已经修掉了。** 从前临近提醒挂在
 * `agent/pre-step` 上，而那个拦截点派发在本轮认领的输入落盘**之前**，于是一次
 * submit 无论多长都只能在**下一轮**被算进去——不多发一句就什么都报不出来。估算
 * 已经搬到 `agent/request`（请求已装配、即将发出），这条绕路没有了。多轮这一档
 * 留着，但**别再拿它来凑"下一轮"**：去抖的水位随运行生灭，多跑一轮就多一条提醒。
 */
async function driveOnce(options: {
  readonly contextWindow?: number | undefined;
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly seed?: ((home: string) => void) | undefined;
  readonly preconfigured?: boolean | undefined;
  /** 依次发出去的几句话。缺省一句短的。 */
  readonly texts?: readonly string[] | undefined;
}): Promise<readonly SeenEvent[]> {
  const seen: unknown[] = [];
  await withHost(
    async (host: ToposHost) => {
      if (options.preconfigured !== true) {
        await host.upsertModel(
          options.contextWindow === undefined
            ? PROFILE
            : { ...PROFILE, contextWindow: options.contextWindow },
          'secret-key',
        );
        await host.selectModel('p1');
      }
      await openWorkspace(host);
      await host.createSession('s-ctx', 'w1');
      // 建会话本身就发一条 `idle`：不先等到 `running`，这里会在运行开始之前
      // 就当作"跑完了"返回，随后 `withHost` 把作用域拆了，运行撞 `CONTEXT_DISPOSED`。
      let started = false;
      let done = (): void => undefined;
      const listener = (envelope: unknown): void => {
        seen.push(envelope);
        const status = envelope as { type?: string; phase?: string };
        if (status.type !== 'status') {
          return;
        }
        if (status.phase === 'running') {
          started = true;
        } else if (status.phase === 'idle' && started) {
          done();
        }
      };
      host.onEnvelope(listener);
      host.attach(listener, 's-ctx', 0);
      for (const text of options.texts ?? ['干点活']) {
        started = false;
        const settled = new Promise<void>((resolve) => {
          done = resolve;
        });
        await host.submit('s-ctx', text, 'workspace-write');
        await settled;
      }
    },
    {
      transport: quietTransport(),
      env: options.env ?? {},
      ...(options.seed === undefined ? {} : { seed: options.seed }),
    },
  );
  return eventsOf(seen);
}

describe('模型档案配了上下文窗口', () => {
  it('临近上限的提醒真的发到界面上，且带的是档案里那个上限', async () => {
    // 100 token 的窗口必然被系统提示词一条撑爆——这一步只验"接上了没有"，
    // 不验估算本身准不准（那是 core 的用例）。
    const events = await driveOnce({ contextWindow: 100 });

    const pressure = events.filter((event) => event.type === 'context.pressure');
    expect(pressure).toHaveLength(1);
    expect(pressure[0]?.limitTokens).toBe(100);
  });

  it('上限原样透传，不是写死的某个数', async () => {
    const events = await driveOnce({ contextWindow: 4321 });

    expect(events.find((event) => event.type === 'context.pressure')?.limitTokens).toBe(4321);
  });
});

/**
 * **这一组是用户视角的那一条，也是这一轮的全部理由。**
 *
 * 档案里只有端点、密钥、模型名——那是绝大多数人配出来的形态，也是今天盘上每一份
 * 既有档案的形态。这一组问的问题只有一个：**这样一台机器，在上下文逼近上限时，
 * 用户看得见任何东西吗？** 在这一轮之前，答案是一个字都看不见。
 */
describe('模型档案没配上下文窗口', () => {
  /**
   * 一次"贴进来一大段"的提交，**就一句**。
   *
   * 按 CJK 每字 1.5 token 折算（`estimate.ts`），取到假定上限的九成——缺省提醒档是
   * 八成，留一成余量给系统提示词的抖动，让这批用例不卡在阈值边界上。
   *
   * **这里从前有第二句"接着说"，现在没有了，而它的消失正是断言的一部分。**
   * 那一句当初是绕路用的：估算挂在 `agent/pre-step` 上，而那个拦截点派发在本步认领的
   * 输入落盘**之前**，于是贴进来的那一大段要等下一轮才算得上——不多提交一次就什么都
   * 报不出来。估算搬到 `agent/request`（请求已装配、即将发出）之后，这一次提交就报得
   * 出来了。**留着那第二句反而会红**：去抖的水位随运行生灭，两次运行各越阈一次就是
   * 两条提醒，而"报得早"这件事会被那个 2 藏起来。
   */
  const NEAR_LIMIT: readonly string[] = [
    '一'.repeat(Math.ceil((ASSUMED_CONTEXT_WINDOW * 0.9) / 1.5)),
  ];

  it('只填了端点、密钥、模型名的档案，聊到逼近上限时真的有信号', async () => {
    const events = await driveOnce({ texts: NEAR_LIMIT });

    const pressure = events.filter((event) => event.type === 'context.pressure');
    expect(pressure).toHaveLength(1);
    // 上限是那个假定值本身，不是某个恰好也算得出来的别的数。
    expect(pressure[0]?.limitTokens).toBe(ASSUMED_CONTEXT_WINDOW);
    // 估算真的越过了那一档，而不是提醒被什么别的东西触发的。
    expect(pressure[0]?.estimatedTokens).toBeGreaterThan(ASSUMED_CONTEXT_WINDOW * 0.8);
  });

  it('那个数是猜的，转录里说得出来——不带出处的具体数字比没有数字更坏', async () => {
    const events = await driveOnce({ texts: NEAR_LIMIT });

    expect(events.filter((event) => event.code === CONTEXT_LIMIT_ASSUMED_CODE)).toHaveLength(1);
  });

  it('假定值只驱动提醒：历史一个字都没有被压缩', async () => {
    // 这条是上一条的对价。假定值可能差一个数量级，拿它去遮蔽真实历史，
    // 用户会发现自己的对话被一个猜出来的数折叠了——而那是不可逆的。
    const events = await driveOnce({ texts: NEAR_LIMIT });

    expect(events.filter((event) => event.code?.startsWith('topos.context.auto-compact'))).toEqual(
      [],
    );
    expect(events.filter((event) => event.code === 'topos.context.compacted')).toEqual([]);
  });

  it('窗口填成非正整数等于没填——不能让一份手改坏的配置把每次运行都炸掉', async () => {
    // `config.json` 是用户手改得到的（还与命令行共用）。插件那边对非正整数是
    // **装配期 RangeError**：不挡在这里的话，一个手滑的 0 会让此后每一次运行
    // 都以一条与上下文毫不相干的异常终止。挡下来之后走的是"没填"那条路，
    // 因此同样按假定值只提醒。
    const events = await driveOnce({
      preconfigured: true,
      texts: NEAR_LIMIT,
      seed: (home) => {
        fs.writeFileSync(
          path.join(home, 'config.json'),
          JSON.stringify({
            version: 2,
            workspaces: [],
            models: {
              currentId: 'p1',
              bindings: {},
              channels: [
                {
                  id: 'c1',
                  displayName: '手工配置',
                  protocol: 'openai-compatible',
                  baseUrl: 'http://127.0.0.1:9',
                  auth: 'bearer',
                },
              ],
              profiles: [
                {
                  id: 'p1',
                  channelId: 'c1',
                  displayName: '手工配置',
                  remoteModelId: 'demo',
                  purpose: 'chat',
                  inputModalities: ['text'],
                  outputModalities: ['text'],
                  defaults: { purpose: 'chat' },
                  fillUsage: [],
                  contextWindow: 0,
                },
              ],
              channelSecrets: { c1: 'secret-key' },
            },
          }),
        );
      },
    });

    expect(events.find((event) => event.type === 'context.pressure')?.limitTokens).toBe(
      ASSUMED_CONTEXT_WINDOW,
    );
    expect(events.filter((event) => event.code?.startsWith('topos.context.auto-compact'))).toEqual(
      [],
    );
  });

  it('离上限还远的时候一声不吭——假定值不是一句每轮都念的免责声明', async () => {
    const events = await driveOnce({});

    expect(events.filter((event) => event.type === 'context.pressure')).toEqual([]);
    expect(events.filter((event) => event.code === CONTEXT_LIMIT_ASSUMED_CODE)).toEqual([]);
  });

  /**
   * **假定值必须容得下一场寻常会话。**
   *
   * 这条钉的是那个数的**下界**，而不是那个数本身——具体取 128K 还是 200K 是判断，
   * 把它抄进断言只是让测试复述常量。真正不能退让的是：**一场普普通通的会话
   * （读几个文件、来回几轮，两三万 token）不该触发那条提醒**。触发了，用户就学会
   * 无视整类提示，于是真正逼近上限的那一次也没人看。
   *
   * 变异检验实测：不加这一条时，把假定值偷偷改成 32000 全绿——上一条只拦得住
   * "连系统提示词都装不下"那种极端取值（约 1.2 万），拦不住"寻常会话就报警"。
   */
  it('两三万 token 的寻常会话不触发假定上限的提醒——否则它就成了噪音', async () => {
    const ordinary = '一'.repeat(Math.ceil(20_000 / 1.5));

    const events = await driveOnce({ texts: [ordinary, '接着说'] });

    expect(events.filter((event) => event.type === 'context.pressure')).toEqual([]);
  });
});

/**
 * **开箱即用：侦测得到窗口就压，不必配任何环境变量。**
 *
 * 这一档从前藏在 `TOPOS_CONTEXT_AUTO_COMPACT` 后面、且**不拨即关**。桌面客户端的
 * 用户不会去设环境变量，于是压力一直在检测、检测到了却什么都不做，撞上限就是
 * 撞上限——那正是"看着有、其实没有"的那类功能。
 *
 * 侦测判据是**这次装配算不算得出比例**：自动压缩的触发点是 `阈值 × 上限`
 * （`auto-compact.ts` 的 `trigger`），上限不知道时这个数根本算不出来。而上限
 * 只有一个来源（模型档案里的 `contextWindow`），所以判据就是它——**知道就压**。
 *
 * 那条"历史会被悄悄折叠"的顾虑没有消失，它由另外两件事扛：压缩发生时转录里有
 * 一条说得出来的留痕（下面这组用的正是那条码），以及设置里关得掉（再下面一条）。
 */
describe('自动压缩', () => {
  it('没设任何环境变量的桌面装配，逼近上限时真的压了', async () => {
    // 这条会话只有系统提示词与一句话，保留窗口（缺省 10 条）之外没有任何东西
    // 可以安全遮蔽——`auto-compact-nothing-to-mask` 正是那一支的留痕码。
    // 用它作判据比"看有没有多一次模型调用"稳：不必真的生成一次摘要。
    const events = await driveOnce({ contextWindow: 100 });

    expect(
      events.some((event) => event.code === 'topos.context.auto-compact-nothing-to-mask'),
    ).toBe(true);
  });

  // 对照的那一支（窗口不知道就整块不装、一条上下文事件都没有）在上面那组里，
  // 不在这里重写一遍。

  it('用户在设置里关掉之后只提醒，历史一个字不动', async () => {
    const events = await driveOnce({
      contextWindow: 100,
      seed: (home) => {
        writeDesktopConfig(home, { autoCompact: false });
      },
    });

    expect(events.some((event) => event.type === 'context.pressure')).toBe(true);
    expect(events.some((event) => event.code?.startsWith('topos.context.auto-compact'))).toBe(
      false,
    );
  });

  it('残留在 shell 里的旧环境变量关不掉它——那一档已经不是判据了', async () => {
    // 删掉一个开关最容易漏的一手：常量没了，读它的那一行还在。真删干净的判据是
    // "拨成 off 也照压"，而不是"grep 不到这个字符串"。
    const events = await driveOnce({
      contextWindow: 100,
      env: { TOPOS_CONTEXT_AUTO_COMPACT: 'off' },
    });

    expect(
      events.some((event) => event.code === 'topos.context.auto-compact-nothing-to-mask'),
    ).toBe(true);
  });
});

/**
 * **两条路的分岔要在装配那一层判得出来，不能只看"这次提没提醒"。**
 *
 * 帧流分不出「上限是配来的」与「上限是猜的」——两者都发同一种 `context.pressure`。
 * 所以这一层直接看交给 `createAgent` 的那份配置：`limitSource` 与 `mode` 两个字段
 * 合起来才是那条裁决本身（**猜出来的数只许提醒，绝不许压缩**）。
 */
describe('装配出来的那份上下文配置', () => {
  const PLAIN = { ...PROFILE };

  it('没配窗口也照装，但上限标着"这是猜的"，且只提醒不压缩', async () => {
    await withHost(async (host: ToposHost) => {
      expect(contextConfigOf(host, PLAIN)).toEqual({
        [CONTEXT_CONFIG_KEY]: {
          limitTokens: ASSUMED_CONTEXT_WINDOW,
          limitSource: 'assumed',
          mode: 'notify',
          lifecycleId: host.lifecycleId,
        },
      });
    });
  });

  it('非正整数一律按"没填"办，四种坏值给出同一份假定装配', async () => {
    await withHost(async (host: ToposHost) => {
      const modes = [0, -1, 1.5, Number.NaN].map(
        (contextWindow) =>
          contextConfigOf(host, { ...PLAIN, contextWindow })[CONTEXT_CONFIG_KEY]?.limitTokens,
      );

      expect(modes).toEqual([
        ASSUMED_CONTEXT_WINDOW,
        ASSUMED_CONTEXT_WINDOW,
        ASSUMED_CONTEXT_WINDOW,
        ASSUMED_CONTEXT_WINDOW,
      ]);
    });
  });

  /**
   * **这一条是那条裁决的守卫。**
   *
   * 用户在设置里开着自动压缩（缺省就是开着），而窗口不知道——此时绝不能压。
   * 把这两个条件写成 `known && autoCompactEnabled(...)` 很容易在某次重构里退化成
   * 只判后者，而退化的现象是：用户的真实对话被一个猜出来的数折叠，转录里那条
   * `topos.context.compacted` 说得出"压了"，却说不出"照着一个假数压的"。
   */
  it('自动压缩开着、但窗口是猜的时候，仍然只提醒', async () => {
    await withHost(async (host: ToposHost) => {
      const assumed = contextConfigOf(host, PLAIN)[CONTEXT_CONFIG_KEY];
      const known = contextConfigOf(host, { ...PLAIN, contextWindow: 200_000 })[CONTEXT_CONFIG_KEY];

      // 同一台机器、同一份桌面配置，差别只在"窗口知不知道"——两档必须分开。
      expect([assumed?.mode, known?.mode]).toEqual(['notify', 'auto']);
    });
  });

  /**
   * **键名引常量，不抄字面量。**
   *
   * 上下文管理搬去了 `@topos/plugin-context`，那份配置因此不再是 `AgentConfig` 上的
   * 一个具名字段，而是 `extensions` 口袋里一格——core 一个键都不认识，只负责原样
   * 带过去。抄一遍 `'topos.context'` 的后果是：抄错了整块安静地不装，而现象只是
   * 一次长任务照旧撞上限而死。
   */
  it('配了就原样给下去，缺省自动压缩，生命周期标识用宿主这一份', async () => {
    await withHost(async (host: ToposHost) => {
      expect(contextConfigOf(host, { ...PLAIN, contextWindow: 200_000 })).toEqual({
        [CONTEXT_CONFIG_KEY]: {
          limitTokens: 200_000,
          // 配来的就说是配来的：这个数不该带着"这是猜的"那条附注去见用户。
          limitSource: 'configured',
          mode: 'auto',
          lifecycleId: host.lifecycleId,
        },
      });
    });
  });

  it('关掉之后退回 notify——两档都钉住，`mode` 写死哪一个都活不下来', async () => {
    await withHost(
      async (host: ToposHost) => {
        expect(
          contextConfigOf(host, { ...PLAIN, contextWindow: 200_000 })[CONTEXT_CONFIG_KEY]?.mode,
        ).toBe('notify');
      },
      {
        seed: (home) => {
          writeDesktopConfig(home, { autoCompact: false });
        },
      },
    );
  });

  /**
   * **只有显式的 `false` 才算关过。**
   *
   * 这份配置是用户手改得到的（还与主题、称呼住同一个文件）。一个手滑的
   * `"autoCompact": "no"` 若被当成"关"，用户会得到一个再也不压缩的客户端，
   * 而界面上没有任何一处说得出为什么——方向必须是"当他没设过"。
   */
  it('配置里那一格坏掉时当作没设过，照压不误', async () => {
    await withHost(
      async (host: ToposHost) => {
        expect(
          contextConfigOf(host, { ...PLAIN, contextWindow: 200_000 })[CONTEXT_CONFIG_KEY]?.mode,
        ).toBe('auto');
      },
      {
        seed: (home) => {
          fs.mkdirSync(path.join(home, DESKTOP_CONFIG_DIRNAME), { recursive: true });
          fs.writeFileSync(
            path.join(home, DESKTOP_CONFIG_DIRNAME, DESKTOP_CONFIG_FILENAME),
            JSON.stringify({ autoCompact: 'no' }),
          );
        },
      },
    );
  });
});

/**
 * **关得掉，而且是从界面上关得掉。**
 *
 * 转录里说得出来只解决一半：用户看见历史被折叠之后，得有地方把它停下来。
 * 判据落在**派发之后能观察到的事实**上（下一次 `desktop.settings` 读回来的值），
 * 不是"返回里有 result 字段"——后者连方法接错了都发现不了。
 */
describe('自动压缩这一档的控制面', () => {
  async function call(host: ToposHost, method: string, params: Record<string, unknown>) {
    return dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  }

  it('关掉之后读回来是关的，再打开又是开的', async () => {
    await withHost(async (host: ToposHost) => {
      await call(host, 'desktop.remember-auto-compact', { enabled: false });
      const off = await host.desktopSettings();
      await call(host, 'desktop.remember-auto-compact', { enabled: true });
      const on = await host.desktopSettings();

      expect([off.autoCompact, on.autoCompact]).toEqual([false, true]);
    });
  });

  it('拨这一档不许把称呼抹掉——同一份配置里住着好几样东西', async () => {
    await withHost(async (host: ToposHost, home: string) => {
      writeDesktopConfig(home, { displayName: '老赵' });

      await call(host, 'desktop.remember-auto-compact', { enabled: false });

      expect((await host.desktopSettings()).displayName).toBe('老赵');
    });
  });

  it('非布尔当场拒绝，而不是被当成某一档悄悄落盘', async () => {
    await withHost(async (host: ToposHost) => {
      const refused = await call(host, 'desktop.remember-auto-compact', { enabled: 'false' });

      expect('error' in refused).toBe(true);
      expect((await host.desktopSettings()).autoCompact).toBeUndefined();
    });
  });
});

/**
 * **写进档案那一刻就把不合法的值挡掉。**
 *
 * 界面上这一格是个输入框，而控制面还对任何连上来的客户端开着。放一个 `0` 或
 * `1.5` 进去，`config.json` 里就留下一个看着已配好、实则一辈子不生效的数——
 * 用户会以为自己开好了上下文管理，而它从未说过一句话。
 */
describe('model.profile.create-many 上的上下文窗口', () => {
  const profile = (channelId: string, contextWindow?: unknown) => ({
    channelId,
    displayName: '本机',
    remoteModelId: 'demo',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: {},
    fillUsage: [],
    ...(contextWindow === undefined ? {} : { contextWindow }),
  });

  async function addChannel(host: ToposHost): Promise<string> {
    const saved = await modelRpc(host, 'model.channel.upsert', {
      displayName: '本机渠道',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:9',
      auth: 'none',
    });
    return (saved as { result: { id: string } }).result.id;
  }

  async function create(
    host: ToposHost,
    channelId: string,
    contextWindow: unknown,
  ): Promise<unknown> {
    return modelRpc(host, 'model.profile.create-many', {
      profiles: [profile(channelId, contextWindow)],
      defaultProfileIndex: 0,
    });
  }

  it('非正整数当场被拒，不是悄悄落盘', async () => {
    await withHost(async (host) => {
      const channelId = await addChannel(host);
      const results = [
        await create(host, channelId, 0),
        await create(host, channelId, -1),
        await create(host, channelId, 1.5),
        await create(host, channelId, '200000'),
      ];

      expect(results.map((one) => 'error' in (one as object))).toEqual([true, true, true, true]);
      expect((await host.listModels()).profiles).toHaveLength(0);
    });
  });

  it('正整数照收，缺省不填也照收——上一条不是把这一格整个关掉了', async () => {
    await withHost(async (host) => {
      const channelId = await addChannel(host);
      await create(host, channelId, 200_000);
      const listed = await host.listModels();

      expect(listed.profiles[0]?.contextWindow).toBe(200_000);

      await modelRpc(host, 'model.profile.create-many', {
        profiles: [{ ...profile(channelId), displayName: '本机二' }],
      });

      expect(
        (await host.listModels()).profiles.find((one) => one.displayName === '本机二')
          ?.contextWindow,
      ).toBeUndefined();
    });
  });
});
