/**
 * 桌面宿主也要把能力**装到模型面前**（记忆 / 工作项 / 子代理 / 流程 / 团队）。
 *
 * 这条与命令行那边是同一个坑，且同样没有任何现象：`@topos/core` 每块都是显式开关，
 * 而 `defaultDriver` 一块都没拨。后果是模型的工具表里少一整批东西，它不报错，
 * 只会如实回答"我做不到"——桌面客户端那边看上去一切正常。
 *
 * 判据落在**传输层收到的请求**上：那是模型真正看见的那一份。`agent.tools`
 * 不作数（core 那边刚修过一个正是两者不一致的缺陷）。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import subagentPlugin from '@test-plugin/subagent';
import teamPlugin from '@test-plugin/team';
import workPlugin from '@test-plugin/work';

import { ToposHost } from '@/host.js';
import { writeSessionSummon } from '@/session-summon.js';

import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';
import { OFFICIAL_PLUGIN_CATALOG } from '../fixtures/official-plugin-catalog.js';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';

/** 本用例要官方插件的真实清单：缺省目录换成桌面发行策略选中的那一份。 */
const withHost: typeof platformWithHost = (run, options = {}) =>
  platformWithHost(run, { pluginCatalog: OFFICIAL_PLUGIN_CATALOG, ...options });

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 一个不联网的端点：说一句话就收工，并把收到的请求留下来。 */
function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 连着调 `count` 次工具再收口。
 *
 * 用 `work_list` 是刻意的：空清单也是**成功**，于是不会先撞上失败预算
 * （那是 12 次，用会失败的工具就测不到轮数了）。
 */
function busyTransport(count: number): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'busy',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const index = requests.length;
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(index)}` };
      if (index < count) {
        yield { type: 'tool_call_start', callId: `c${String(index)}`, name: 'work_list' };
        yield {
          type: 'tool_call_input_delta',
          callId: `c${String(index)}`,
          partialJson: JSON.stringify({ text: '查一下' }),
        };
        yield { type: 'tool_call_end', callId: `c${String(index)}` };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '做完了' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 跑一轮真的运行（走 `defaultDriver`），把模型收到的工具名交出来。 */
async function toolsSeenByModel(
  env: Readonly<Record<string, string>> = {},
  before?: (host: ToposHost) => Promise<void>,
  withSubagentCatalog = false,
): Promise<readonly string[]> {
  const transport = recordingTransport();
  await driveOnce(transport, env, before, withSubagentCatalog);
  return (transport.requests[0]?.tools ?? []).map((tool) => tool.name);
}

/** 起一次真运行并等它落回 idle。`before` 在建完会话、提交之前跑。 */
async function driveOnce(
  transport: ModelTransport,
  env: Readonly<Record<string, string>> = {},
  before?: (host: ToposHost) => Promise<void>,
  withSubagentCatalog = false,
): Promise<void> {
  const pluginContributions = await contributionsOf([
    { id: '@topos/plugin-work', module: workPlugin },
    { id: '@topos/plugin-team', module: teamPlugin },
    ...(withSubagentCatalog ? [{ id: '@topos/plugin-subagent', module: subagentPlugin }] : []),
  ]);
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-caps', 'w1');
      await before?.(host);
      await host.submit('s-caps', '干点活', 'workspace-write');
      // 运行是后台起的：等它把状态落回 idle，那时请求已经发过了。
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
    },
    { transport, env, pluginContributions },
  );
}

describe('桌面宿主的缺省装配', () => {
  it('旧静态兜底不再具体化已迁移的子代理', async () => {
    const transport = recordingTransport();
    await driveOnce(transport);
    const request = transport.requests[0];
    const names = (request?.tools ?? []).map((tool) => tool.name);

    expect(names).toContain('work_create');
    expect(names).not.toContain('subagent_start');
  });

  it('真实插件目录把子代理运行贡献接到模型工具表', async () => {
    const names = await toolsSeenByModel({}, undefined, true);

    expect(names).toContain('subagent_start');
  });

  /** 工作项是钉死的上下文插件的必需依赖，关不掉（用户裁决 2026-10-11，design §23.27）；其余照常可关。 */
  it('可关的都关得掉；被必备插件依赖的工作项 TOPOS_WORK=0 也关不掉', async () => {
    const names = await toolsSeenByModel({ TOPOS_WORK: '0', TOPOS_SUBAGENT: '0' });

    expect(names).toContain('work_create');
    expect(names).not.toContain('subagent_start');
  });

  it('没点名团队即单人会话：没有黑板', async () => {
    const names = await toolsSeenByModel();

    expect(names).not.toContain('blackboard_write');
  });

  /**
   * **会话级的团队选择要真的进装配**（`topos-team-runtime` tasks 3/4）。
   *
   * 判据必须落在**模型收到的工具表**上，不是"文档写进去了"：会话召唤文档自己
   * 那几条用例只证明状态存得住，证明不了 `capabilitiesOf` 去读了它。这正是本仓
   * TDD 流程里 Wire 那一步——`orphanJobsOf` 就是有实现、有用例、零调用者的先例。
   */
  it('会话上选了团队，下一轮运行的工具表里就有黑板', async () => {
    const names = await toolsSeenByModel({}, async (host) => {
      await writeSessionSummon(await host.workspaceOf('w1'), 's-caps', {
        provider: 'expert-package',
        id: 'gpt-researcher-team',
      });
    });

    expect(names).toContain('blackboard_write');
    expect(names).toContain('blackboard_read');
    expect(names).not.toContain('subagent_start');
  });

  it('团长运行不再由 Host 特判关闭子代理，成员禁令仍由 Team owner 执行', async () => {
    const names = await toolsSeenByModel(
      {},
      async (host) => {
        await writeSessionSummon(await host.workspaceOf('w1'), 's-caps', {
          provider: 'expert-package',
          id: 'gpt-researcher-team',
        });
      },
      true,
    );

    expect(names).toContain('subagent_start');
  });

  it('会话上显式选了"不带"时没有黑板，环境变量也不再给初值', async () => {
    const names = await toolsSeenByModel({ TOPOS_TEAM: 'gpt-researcher-team' }, async (host) => {
      await writeSessionSummon(await host.workspaceOf('w1'), 's-caps', undefined);
    });

    expect(names).not.toContain('blackboard_write');
  });

  it('会话没选过时不带任何团队：TOPOS_TEAM 不再点名带队（design §23.4）', async () => {
    const names = await toolsSeenByModel({ TOPOS_TEAM: 'gpt-researcher-team' });

    expect(names).not.toContain('blackboard_write');
  });

  /**
   * **管理面在单人会话里就要有**（`topos-team-runtime` tasks 5）。
   *
   * 跟着团队装的话，模型永远召集不了第一个团队——而那正是用户实测撞上的那句
   * 「我让派专家团队，llm 说没有 team 这个专家」。它说的是实话：它手上确实
   * 只有黑板两件套，而黑板要有团队才装。
   */
  it('没有团队的会话里也有 team_start / team_create——第一个团队要从这里召集', async () => {
    /*
     * 管理面是延迟加载的一组（`openspec/changes/topos-deferred-capabilities`）：第一步的表上
     * 只有加载工具，加载之后的下一步才有这两件。判据仍是「单人会话够得着它们」。
     */
    const requests: TransportRequest[] = [];
    await driveOnce({
      id: 'load-admin',
      async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
        requests.push(request);
        yield { type: 'message_start', messageId: `m${String(requests.length)}` };
        if (requests.length === 1) {
          yield { type: 'tool_call_start', callId: 'load', name: 'load_capability' };
          yield {
            type: 'tool_call_input_delta',
            callId: 'load',
            partialJson: JSON.stringify({ names: ['team-admin'] }),
          };
          yield { type: 'tool_call_end', callId: 'load' };
          yield { type: 'stop', reason: 'tool_use' };
        } else {
          yield { type: 'text_delta', text: '好' };
          yield { type: 'stop', reason: 'end_turn' };
        }
        yield { type: 'usage', usage: USAGE };
      },
    });
    const first = (requests[0]?.tools ?? []).map((tool) => tool.name);
    const names = (requests[1]?.tools ?? []).map((tool) => tool.name);

    expect(first).toContain('load_capability');
    expect(names).toContain('team_start');
    expect(names).toContain('team_create');
  });
});

describe('缺省轮数预算', () => {
  it('连着二十五步都还在干活时不被截断', async () => {
    const transport = busyTransport(25);

    await driveOnce(transport);

    // 库的缺省是 20：宿主若没覆盖它，这里只会有 20 次请求，
    // 而用户看到的是一个卡在半截的回答，界面上没有任何东西说它是被掐断的。
    expect(transport.requests.length).toBe(26);
  });
});
