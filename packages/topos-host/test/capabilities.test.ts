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

import { createConnectorStore } from '@topos/plugin-assistant-channels';

import { handleCapability } from '@/capability-rpc.js';
import { ToposHost } from '@/host.js';
import { writeSessionSummon } from '@/session-team.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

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
 * 用 `memory_search` 是刻意的：查不到也是**成功**，于是不会先撞上失败预算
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
        yield { type: 'tool_call_start', callId: `c${String(index)}`, name: 'memory_search' };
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
): Promise<readonly string[]> {
  const transport = recordingTransport();
  await driveOnce(transport, env, before);
  return (transport.requests[0]?.tools ?? []).map((tool) => tool.name);
}

/** 造一条当前工作区的收件绑定：没有绑定时 `connectorTools` 本来就不贡献工具。 */
async function seedConnectorBinding(host: ToposHost): Promise<void> {
  const store = createConnectorStore(host.process.docs, host.userId);
  await store.update((state) => {
    state.connections.push({
      id: 'c1',
      provider: 'weixin',
      name: '微信',
      revision: 1,
      workspaceId: 'w1',
      receive: true,
      send: true,
      allowedSenders: ['u1'],
      allowedGroups: [],
      sandboxMode: 'workspace-write',
      health: 'ready',
    });
    state.bindings.push({
      id: 'b1',
      connectionId: 'c1',
      workspaceId: 'w1',
      sessionId: 'connector-b1',
      sender: 'u1',
      conversation: 'u1',
      group: false,
    });
  });
}

/** 起一次真运行并等它落回 idle。`before` 在建完会话、提交之前跑。 */
async function driveOnce(
  transport: ModelTransport,
  env: Readonly<Record<string, string>> = {},
  before?: (host: ToposHost) => Promise<void>,
): Promise<void> {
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
    { transport, env },
  );
}

describe('桌面宿主的缺省装配', () => {
  it('记忆、工作项、子代理、流程都在模型的工具表里', async () => {
    const names = await toolsSeenByModel();

    expect(names).toContain('memory_write');
    expect(names).toContain('work_create');
    expect(names).toContain('subagent_start');
    expect(names).toContain('workflow_load');
  });

  it('每块都关得掉，且关掉工作项时流程一并消失', async () => {
    const names = await toolsSeenByModel({ TOPOS_WORK: '0', TOPOS_SUBAGENT: '0' });

    expect(names).not.toContain('work_create');
    expect(names).not.toContain('workflow_load');
    expect(names).not.toContain('subagent_start');
    // 记忆不跟着工作项走——它是独立的一块。
    expect(names).toContain('memory_write');
  });

  it('没点名团队即单人会话：没有黑板', async () => {
    const names = await toolsSeenByModel();

    expect(names).not.toContain('blackboard_write');
  });

  /**
   * **会话级的团队选择要真的进装配**（`topos-team-runtime` tasks 3/4）。
   *
   * 判据必须落在**模型收到的工具表**上，不是"文档写进去了"：`session-team.ts` 自己
   * 那几条用例只证明状态存得住，证明不了 `capabilitiesOf` 去读了它。这正是本仓
   * TDD 流程里 Wire 那一步——`orphanJobsOf` 就是有实现、有用例、零调用者的先例。
   */
  it('会话上选了团队，下一轮运行的工具表里就有黑板', async () => {
    const names = await toolsSeenByModel({}, async (host) => {
      await writeSessionSummon(await host.workspaceOf('w1'), 's-caps', {
        kind: 'team',
        id: 'gpt-researcher-team',
      });
    });

    expect(names).toContain('blackboard_write');
    expect(names).toContain('blackboard_read');
    expect(names).not.toContain('subagent_start');
  });

  it('会话上显式选了"不带团队"时压过环境变量——用户关掉的东西不许自己回来', async () => {
    const names = await toolsSeenByModel({ TOPOS_TEAM: 'gpt-researcher-team' }, async (host) => {
      await writeSessionSummon(await host.workspaceOf('w1'), 's-caps', undefined);
    });

    expect(names).not.toContain('blackboard_write');
  });

  it('会话没选过时仍跟着 TOPOS_TEAM——既有部署升级之后团队不会凭空消失', async () => {
    const names = await toolsSeenByModel({ TOPOS_TEAM: 'gpt-researcher-team' });

    expect(names).toContain('blackboard_write');
  });

  /**
   * **管理面在单人会话里就要有**（`topos-team-runtime` tasks 5）。
   *
   * 跟着团队装的话，模型永远召集不了第一个团队——而那正是用户实测撞上的那句
   * 「我让派专家团队，llm 说没有 team 这个专家」。它说的是实话：它手上确实
   * 只有黑板两件套，而黑板要有团队才装。
   */
  it('没有团队的会话里也有 team_start / team_create——第一个团队要从这里召集', async () => {
    const names = await toolsSeenByModel();

    expect(names).toContain('team_start');
    expect(names).toContain('team_create');
  });

  /**
   * **技能安装也在工具表里。**
   *
   * 缺了它的后果实测过（用户真实会话，38 条事件）：他说「安装这个技能」并给了
   * 一个 git 地址，模型手里没有工具，只能改用 `Bash` 手工克隆——而沙箱的环境表是
   * 空的（`$HOME` 为空、`PATH` 里没有 git / npx），`<ws>/skills/` 又在可写边界之外。
   * 十四次调用一路撞 `npx: command not found`、`/.nvm/...`、npm 缓存无权限，
   * 最后技能装进了 `~/.claude/skills` 而**不是工作区**——`Skill` 永远加载不到它。
   * 全程没有任何一处报错。
   *
   * 判据仍落在**传输层收到的请求**上：`agent.tools` 不作数。
   */
  it('技能安装在模型的工具表里，且关得掉', async () => {
    expect(await toolsSeenByModel()).toContain('skill_install');
    expect(await toolsSeenByModel({ TOPOS_SKILL_INSTALL: '0' })).not.toContain('skill_install');
  });

  /**
   * **连接器同样要受能力开关约束。**
   *
   * 这一块与技能安装、MCP 是同一条规矩，但它比那两块更硬：`connector_send` 会把
   * 工作区文件发到本机之外。用户在插件页关掉「连接器」之后，只要历史绑定还在，
   * 工具就仍然装在模型手里——关掉的开关拦不住一次外发。
   *
   * 判据同样落在**传输层收到的请求**上。
   */
  it('连接器在模型的工具表里，且在插件页关掉后消失', async () => {
    expect(await toolsSeenByModel({}, seedConnectorBinding)).toContain('connector_send');
    expect(
      await toolsSeenByModel({}, async (host) => {
        await seedConnectorBinding(host);
        await handleCapability(host, 'capability.set', { id: 'connectors', enabled: false });
      }),
    ).not.toContain('connector_send');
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
