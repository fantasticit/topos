/**
 * **召唤一个专家团，而派活的能力块关着。**
 *
 * 用户实测到的原话是模型自己说的：
 *
 * > 本运行时我的工具表里没有派活通道（无 `work_create` / `subagent_start`），
 * > 按团章本应由成员瑞思（user-researcher）产出的这份研究，这次只能由我直接完成。
 *
 * 复现出来的链条是（`TOPOS_WORK=0`，实测）：`work` 关掉 → `requires` 把 `team`
 * 一起关掉（`host-capabilities.ts` 的级联）→ `teamRuntimeOf` 返回 `undefined`，
 * **而主理人正文照样装进系统提示词**。于是模型读到一份写着"这份研究由瑞思做"的
 * 团章，手里却没有派活工具。
 *
 * **它整条路上一个字都不响**：召唤成功、提交成功、这一轮跑完，只有模型在正文里
 * 道了个歉。用户看到的是"这个团队不干活"，而真正的原因是一个他自己关掉的开关。
 *
 * 两条闸，各守一个时序：
 *
 *  1. **召唤那一刻**：关着的时候拒绝，且说得出要开哪一个——用户此刻正在做这个动作，
 *     错误落在这里才是可行动的；
 *  2. **提交那一刻**：先召唤、后关掉，同一个洞换个时序又开。这一条守它。
 *
 * 两条都断**错误码 + 理由里点到那个能力块的名字**，不只是"抛了"：抛在别处
 * （比如撞 `TEAM_NOT_FOUND`）说明闸没生效，而现象一样是"报了个错"。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 随仓预制的专家团：`expertType: team`，主理人正文即团章。 */
const TEAM = 'product-strategy-team';

function saysOneWord(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'capability-probe',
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

interface RpcError {
  /** **领域码在 `data.code`**，`error.code` 是 JSON-RPC 的数字码（恒 -32000）。 */
  readonly error?: { readonly message?: string; readonly data?: { readonly code?: string } };
}

/** 召唤一次，回 JSON-RPC 那份回话（成功或失败都回，由调用方断）。 */
async function summonUnder(env: Record<string, string>): Promise<RpcError> {
  let reply: RpcError = {};
  await withHost(
    async (host: ToposHost) => {
      await openWorkspace(host);
      await host.createSession('s-cap', 'w1');
      reply = (await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-team.select',
        params: { workspaceId: 'w1', sessionId: 's-cap', kind: 'team', id: TEAM },
      })) as RpcError;
    },
    { env },
  );
  return reply;
}

describe('协同所需的能力未启用时不许把专家团召唤下去', () => {
  it('关着 work 时召唤当场拒，理由点得出是哪一块', async () => {
    const reply = await summonUnder({ TOPOS_WORK: '0' });

    expect(reply.error?.data?.code).toBe('ASSET_PROVIDER_DISABLED');
    /*
     * **断的是结构，不是措辞**（`rules/user-facing-copy.md`）：这句话里不许出现
     * 任何内部标识。断具体文案会把一次正常的措辞改进变成一片红，而这一条改写
     * 措辞不会误红、把 `team` / `work` 抛回给用户则当场红。
     *
     * 这条用例的第一版自己就犯过：它断的是 `toContain('work')`——把"泄漏内部标识"
     * 钉成了合约。
     */
    const message = reply.error?.message ?? '';
    expect(message).not.toBe('');
    for (const id of ['team', 'work', 'subagent', 'workflow']) {
      expect(message).not.toContain(id);
    }
  });

  it('开着的时候照常召唤得下去——闸不许把正常那条路一起关掉', async () => {
    const reply = await summonUnder({});

    expect('error' in reply).toBe(false);
  });

  /**
   * **先召唤、后关掉。** 只在召唤那一刻设闸的话，这条路仍然通向同一个静默降级：
   * 会话里躺着一个团队引用，而这一轮既没有团队运行时、也没有派活工具。
   */
  it('召唤之后再关掉，下一次提交当场拒，而不是照跑一轮再由模型道歉', async () => {
    const transport = saysOneWord();
    let failure: unknown;
    await withHost(
      async (host: ToposHost) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-cap', 'w1');
        const ok = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: '@topos/plugin-team.select',
          params: { workspaceId: 'w1', sessionId: 's-cap', kind: 'team', id: TEAM },
        });
        expect('error' in ok).toBe(false);
        /*
         * 这一刻用户去插件页把工作项那一格关了。**走的是界面真正写的那份文档**
         * （`capabilities/disabled.json`），不是环境变量——环境变量是部署方的决定，
         * 而这条用例要复现的是用户自己拨的那个开关。
         */
        await writeDisabledCapabilities(host.process.docs, new Set(['work']));
        failure = await host.submit('s-cap', '你好', 'workspace-write').catch((e: unknown) => e);
        const cleared = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: '@topos/plugin-team.clear',
          params: { workspaceId: 'w1', sessionId: 's-cap' },
        });
        expect('result' in cleared).toBe(true);
        const current = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 3,
          method: '@topos/plugin-team.current',
          params: { workspaceId: 'w1', sessionId: 's-cap' },
        });
        expect('result' in current && current.result).toEqual({ summoned: null });
      },
      { transport },
    );

    expect((failure as { code?: string } | undefined)?.code).toBe('ASSET_PROVIDER_DISABLED');
    // **一条模型请求都没发出去**：跑完再道歉正是这条用例要消灭的形态。
    expect(transport.requests).toHaveLength(0);
  });
});
