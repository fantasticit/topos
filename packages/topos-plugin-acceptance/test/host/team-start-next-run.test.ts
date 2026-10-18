/**
 * **模型自己召集团队，下一轮真的带上它。**
 *
 * 这条是本 change 的整条链：`team_start` → 会话状态 → `capabilitiesOf` → 下一轮的
 * 工具表。每一环都有自己的用例，但**没有一条能证明它们接上了**——`orphanJobsOf`
 * 就是有实现、有用例、零调用者的先例，CLAUDE.md 至今把它记着。
 *
 * 判据落在**传输层收到的两次请求**上：第一轮不该有黑板（团队还没生效），
 * 第二轮该有。只断言"文档写进去了"证明不了任何事。
 *
 * 「下一轮才生效」不是实现偷懒，是 D2 那条裁决：工具表与提示词节在运行开始时装配，
 * 中途热插等于让同一次运行的后半段看到前半段日志里没有的东西。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import teamPlugin from '@test-plugin/team';
import workPlugin from '@test-plugin/work';

import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';
import { OFFICIAL_PLUGIN_CATALOG } from '../fixtures/official-plugin-catalog.js';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';

/** 本用例要官方插件的真实清单：缺省目录换成桌面发行策略选中的那一份。 */
const withHost: typeof platformWithHost = (run, options = {}) =>
  platformWithHost(run, { pluginCatalog: OFFICIAL_PLUGIN_CATALOG, ...options });

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * 第一轮调一次 `team_start` 再收口，之后每轮直接收口。
 *
 * 用真的工具调用而不是直接写文档：这条链要验的正是"模型调得到它"。
 */
function callsTeamStart(team: string): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'team-start',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const index = requests.length;
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(index)}` };
      if (index === 0) {
        // 管理面是延迟加载的一组：先加载，`team_start` 从下一步起才在表上。
        yield { type: 'tool_call_start', callId: 'load', name: 'load_capability' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'load',
          partialJson: JSON.stringify({ names: ['team-admin'] }),
        };
        yield { type: 'tool_call_end', callId: 'load' };
        yield { type: 'stop', reason: 'tool_use' };
      } else if (index === 1) {
        yield { type: 'tool_call_start', callId: 'c0', name: 'team_start' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c0',
          partialJson: JSON.stringify({ name: team }),
        };
        yield { type: 'tool_call_end', callId: 'c0' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function toolNamesOf(request: TransportRequest | undefined): readonly string[] {
  return (request?.tools ?? []).map((tool) => tool.name);
}

describe('模型召集团队之后，下一轮的工具表里才有黑板', () => {
  it('本轮召集、下一轮生效，且两轮的差别就是黑板', async () => {
    const transport = callsTeamStart('gpt-researcher-team');
    const pluginContributions = await contributionsOf([
      { id: '@topos/plugin-work', module: workPlugin },
      { id: '@topos/plugin-team', module: teamPlugin },
    ]);

    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-team', 'w1');
        // 第一轮：模型调 team_start，然后本轮继续（同一次运行内的第二次请求）。
        await host.submit('s-team', '组个调研团队', 'workspace-write');
        await waitIdle(host);
        // 第二轮：新的一次运行，装配时才会读到刚才落下的选择。
        await host.submit('s-team', '开始干活', 'workspace-write');
        await waitIdle(host);
      },
      { transport, pluginContributions },
    );

    // 第一轮开工时还没有团队：这一条同时排除了"黑板本来就一直在"。
    expect(toolNamesOf(transport.requests[0])).not.toContain('blackboard_write');
    // 同一次运行的后半段也不该有——热插正是 D2 禁止的那件事。
    expect(toolNamesOf(transport.requests[1])).not.toContain('blackboard_write');
    expect(toolNamesOf(transport.requests[2])).not.toContain('blackboard_write');
    // 下一次运行才有。
    expect(toolNamesOf(transport.requests.at(-1))).toContain('blackboard_write');
  });
});

async function waitIdle(host: {
  onEnvelope: (fn: (e: unknown) => void) => () => void;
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
