/**
 * **召唤：让用户带着一个专家说话**（`topos-expert-market` D4 / 第 8 步）。
 *
 * 这条链在本轮之前**产线零调用者**（tasks.md 已知口子 ①）：`AgentConfig.promptOverrides`
 * 没有写入方、`roster.persona` 算得出来没人要、`skillsFollowingSummon` 按
 * `namespace === summoned` 过滤而 `summoned` 是团队名、`namespace` 是包 id——两个名字
 * 空间，那个 filter 永远为空。32 份自带技能正文一条都进不了模型。
 *
 * 这个文件验的是**那条链真的通了**，判据逐字取自 design D4：
 *
 * > 召唤之后模型的系统提示词里**真的换成了那个专家的正文**，而不是在原来的提示词
 * > 后面追加一段「请扮演……」。
 *
 * ## 为什么"没有宿主那句人格"这条断言不能省
 *
 * 只断言「有它自己的正文」的话，一份**追加成另一节**的实现照样能过——两节 id 不同、
 * order 合法、装配成功、零报错，而现象只是"这个专家有时候像它、有时候不像"。
 * `prompt/override.ts` 整个模块防的就是那个形态，这里必须把它钉死。
 */
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamsDirOf } from '@topos/plugin-team/node';

import type {
  ModelStreamChunk,
  ModelTransport,
  TransportRequest,
  WorkspaceContext,
} from '@topos/core';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { BRAND_NAME } from '@/brand.js';
import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      '@topos/plugin-skill',
      '@topos/plugin-subagent',
      '@topos/plugin-team',
      '@topos/plugin-work',
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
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

/** 预制包 `ui-designer`：`expertType: agent`，自带三份技能。 */
const PACKAGE = 'ui-designer';
/** 它 `agents/ui-designer.md` 的**正文**里的一句（不是 frontmatter 里的描述）。 */
const OWN_PERSONA = 'You are **UI Designer**, an expert user interface designer';
/** 宿主 `prompts/05-persona.md` 那一节。被替换掉之后它一个字都不该在。 */
/*
 * 宿主那句人格。**名字从常量拼**，不写死——改名那一轮这里漏了网，而它断言的是
 * 「没召唤时仍是宿主的人格」，写死的话改完名字这条会红在一个与它无关的理由上。
 */
const HOST_PERSONA = `你是 **${BRAND_NAME}，用户的智能管家**`;
/** 它自带技能在目录里的名字。**带命名空间**——命名空间就是包 id。 */
const OWN_SKILL = 'ui-designer/impeccable';

/**
 * 工作区里手写的一个团队。
 *
 * **不用随仓预制的那几个**：它们此刻正在被另一条并行改动从 `TEAM.md` 迁成专家包，
 * 而这条用例要验的是「`TEAM.md` 那一路一个字节都没变」——把判据绑在一份自己铺的
 * 资产上，它验的就还是那件事。`planner` / `reviewer` 是 core 自带的两位专家
 * （`assertTeamExpertsExist` 认它们）。
 */
const TEAM_NAME = 'review';
const TEAM_MD = [
  '---',
  `name: ${TEAM_NAME}`,
  'description: 评审团',
  'leader: planner',
  '---',
  '',
  '## 团章',
  '',
  '把变更评审到可以合并。',
  '',
  '## 成员',
  '',
  '- 审阅: reviewer',
  '',
].join('\n');

async function writeTeam(workspace: WorkspaceContext): Promise<void> {
  await workspace.process.docs.write(
    path.join(teamsDirOf(workspace.scope.paths), TEAM_NAME, 'TEAM.md'),
    TEAM_MD,
  );
}

function saysOneWord(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'summon-probe',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 先不给 `name` 问一次技能清单，再说一句话收工。
 *
 * 完整技能清单不在系统提示词里（实测 2,287 字符、每轮必发），但名称索引常驻。
 * 因此这里同时观察第一轮的名称作用域，以及第二次请求里按需取得的描述。
 */
function asksForSkills(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let asked = false;
  return {
    id: 'summon-skill-probe',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (asked) {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        asked = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'Skill' };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{}' };
        yield { type: 'tool_call_end', callId: 'c1' };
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

async function idle(host: ToposHost): Promise<void> {
  await new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (envelope.type === 'status' && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
}

/** 跑一轮，回这一轮发给模型的那些请求。`summon` 为 `undefined` 即不召唤。 */
async function runAll(
  summon?: { provider: string; id: string },
  scripted?: ModelTransport & { readonly requests: TransportRequest[] },
): Promise<readonly TransportRequest[]> {
  const transport = scripted ?? saysOneWord();
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      await writeTeam(await host.workspaceOf('w1'));
      await host.createSession('s-summon', 'w1');
      if (summon !== undefined) {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'summon.select',
          params: { workspaceId: 'w1', sessionId: 's-summon', ...summon },
        });
        // 召唤没成功的话，下面每一条断言都会去验一个没发生过的事。
        expect('error' in reply).toBe(false);
      }
      await host.submit('s-summon', '你好', 'workspace-write');
      await idle(host);
    },
    { transport },
  );
  return transport.requests;
}

/** 只要第一次那份（大多数用例问的是"这一轮的系统提示词"）。 */
async function runOnce(summon?: { provider: string; id: string }): Promise<TransportRequest> {
  return (await runAll(summon))[0] as TransportRequest;
}

describe('召唤一个专家', () => {
  it('真实 Skill 插件自行把专家包技能投影到召唤目录', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'summon.list',
        params: { workspaceId: 'w1' },
      });
      const result = 'result' in reply ? reply.result : undefined;
      const experts = (result as { experts?: readonly Record<string, unknown>[] } | undefined)
        ?.experts;
      const found = experts?.find((entry) => entry.id === PACKAGE);

      expect(found?.skills).toEqual(expect.arrayContaining([OWN_SKILL]));
    });
  });

  it('这一轮的系统提示词里是它自己的正文，宿主那句人格已经不在', async () => {
    const system = systemTextOf(await runOnce({ provider: 'expert-package', id: PACKAGE }));

    expect(system).toContain(OWN_PERSONA);
    // **替换而不是追加**：宿主那一节被剔出装配面，不是躺在它旁边。
    expect(system).not.toContain(HOST_PERSONA);
  });

  it('没召唤时仍是宿主的人格——召唤是一次显式动作，不是缺省', async () => {
    const system = systemTextOf(await runOnce());

    expect(system).toContain(HOST_PERSONA);
    expect(system).not.toContain(OWN_PERSONA);
  });

  /**
   * **自带技能跟着主人走**（第 5 步）。本轮之前这条恒空转：`skillsFollowingSummon`
   * 拿到的是团队名，而命名空间是包 id，两个名字空间对不上，filter 永远为空。
   */
  it('自带技能的名称与完整清单都跟着主人走，未召唤时一份都不进', async () => {
    const [summoned, plain] = await Promise.all([
      runAll({ provider: 'expert-package', id: PACKAGE }, asksForSkills()),
      runAll(undefined, asksForSkills()),
    ]);
    const fetched = (requests: readonly TransportRequest[]): string =>
      JSON.stringify(requests[1]?.messages ?? []);

    expect(fetched(summoned)).toContain(OWN_SKILL);
    expect(fetched(plain)).not.toContain(OWN_SKILL);
    const summonedSystem = systemTextOf(summoned[0] as TransportRequest);
    const plainSystem = systemTextOf(plain[0] as TransportRequest);
    // 名称随主人进入索引，描述仍要模型按需取得。
    expect(summonedSystem).toContain(OWN_SKILL);
    expect(summonedSystem).not.toContain('Create distinctive, production-grade');
    expect(fetched(summoned)).toContain('Create distinctive, production-grade');
    // 未召唤时，名称索引与完整清单两条路都看不到它。
    expect(plainSystem).not.toContain(OWN_SKILL);
  });

  /**
   * **边界②：被召唤的专家不是团队成员，因此派得动子代理**（D4 的裁决）。
   *
   * 团章那条「成员不许派子代理」的对象是成员；被召唤的这一位没有团章、也不在
   * 任何名单上，把那条规矩套到他头上等于凭空多一道没人裁决过的闸。
   */
  it('召唤之后仍然派得动子代理——那条禁令的对象是团队成员，不是被召唤的人', async () => {
    const request = await runOnce({ provider: 'expert-package', id: PACKAGE });

    expect((request.tools ?? []).map((one) => one.name)).toContain('subagent_start');
  });

  /**
   * **边界①：工具表不裁**。
   *
   * 倾向「照用专家的 tools / mode」的论证前提是**专家声明过自己的工具面**
   * （`ExpertConfig.tools`）。被召唤的是一个**专家包**，而专家包的清单里刻意没有
   * 这一栏（`expert/roster.ts`：能在数据里写下自己的工具面，等于白名单不存在）。
   * 唯一现成的那一份 `EXPERT_PACKAGE_DEFAULTS` 自己的文件头写着它是**成员**的工具面
   * （只读那一套）——拿它去裁被召唤的人，结果是"召唤了前端开发工程师之后写不了
   * 文件"，而用户在提交时自己选的沙箱档位说的是另一回事。
   */
  it('召唤不改这一轮的工具面——用户选的沙箱档位说了算', async () => {
    const [summoned, plain] = await Promise.all([
      runOnce({ provider: 'expert-package', id: PACKAGE }),
      runOnce(),
    ]);

    expect((summoned.tools ?? []).map((one) => one.name).sort()).toEqual(
      (plain.tools ?? []).map((one) => one.name).sort(),
    );
  });
});

describe('召唤一个专家团', () => {
  /**
   * **`TEAM.md` 那一路一个字节都没变**：团章仍然进系统提示词，人格仍然是宿主的
   * （那一半没有主理人正文）。判据落在团章正文上而不是"没报错"——装不上团队时
   * 这一轮照样跑完，什么都不响。
   */
  it('工作区里手写的团队仍然带得起来，团章进了系统提示词', async () => {
    const system = systemTextOf(await runOnce({ provider: '@topos/plugin-team', id: TEAM_NAME }));

    expect(system).toContain('把变更评审到可以合并');
    expect(system).toContain(HOST_PERSONA);
  });

  /**
   * 专家包里的**专家团**（`expertType: team`）走的是另一半：它有主理人正文、没有团章
   * （`topos-expert-market` 已知口子 ⑭ 记的正是这两份并行表示）。召唤它时换的是人格。
   */
  it('专家包里的团队，被召唤的是它的主理人正文', async () => {
    const system = systemTextOf(
      await runOnce({ provider: 'expert-package', id: 'product-strategy-team' }),
    );

    expect(system).not.toContain(HOST_PERSONA);
    expect(system).toContain('产品战略团队');
  });
});
