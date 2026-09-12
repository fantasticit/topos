/**
 * **技能要开本机网页时，宿主把这次打开接管下来**（`topos-preview-open-url` D1/D3）。
 *
 * 判据落在**两件事同时发生**上：那条命令没有执行（模型收到一条替代结果），并且订着这条
 * 会话的客户端收到了地址。少任何一件这个功能都是坏的——只替代不通知，用户得到的是
 * "说好打开了却什么都没有"；只通知不替代，系统浏览器照旧弹出来，白接管一场。
 */
import { describe, expect, it } from 'vitest';

import { TOOLS_PRE_EXECUTE } from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';
import type { AgentEnvelope } from '@/types.js';

const OPEN_LOCAL = 'open http://127.0.0.1:56417/?doc=demo';

/** 起一条跑着的会话，订上它，把一次工具调用送进执行前那个拦截点。 */
async function fireOpen(command: string, options?: { attach?: boolean; maxSubprocesses?: number }) {
  return withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      host.sessions.setPhase('s1', 'running', { runId: 'run-1', lastSeq: 0 });
      const seen: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope) => {
        seen.push(envelope);
      };
      const off = host.onEnvelope(listener);
      if (options?.attach !== false) {
        // 带内容的信封只发给订过这条会话的人（`deliverScoped`），不订就收不到。
        host.attach(listener, 's1', 0);
      }
      let ran = false;
      const decision = await host.process.registry.events.run(
        TOOLS_PRE_EXECUTE,
        { runId: 'run-1', call: { callId: 'c1', name: 'Bash' }, input: { command } },
        async () => {
          ran = true;
          return { kind: 'proceed' as const };
        },
      );
      off();
      return { decision, ran, seen };
    },
    options?.maxSubprocesses === undefined ? {} : { maxSubprocesses: options.maxSubprocesses },
  );
}

describe('本机网页的打开被接管', () => {
  it('命令不执行，模型收到一条说明它已经在预览区里的结果', async () => {
    const { decision, ran } = await fireOpen(OPEN_LOCAL);

    expect(ran).toBe(false);
    expect(decision.kind).toBe('substitute');
    expect(decision.kind === 'substitute' && decision.result.ok).toBe(true);
  });

  it('地址随信封送到客户端', async () => {
    const { seen } = await fireOpen(OPEN_LOCAL);

    expect(
      seen.filter((envelope) => envelope.type === 'preview').map((envelope) => envelope),
    ).toEqual([{ type: 'preview', sessionId: 's1', url: 'http://127.0.0.1:56417/?doc=demo' }]);
  });

  it('不是本机地址的照旧执行，且一条信封都不发', async () => {
    const { decision, ran, seen } = await fireOpen('open https://notlocalhost/');

    expect([decision.kind, ran]).toEqual(['proceed', true]);
    expect(seen.some((envelope) => envelope.type === 'preview')).toBe(false);
  });

  /**
   * **接管必须排在子进程预算那道闸之前。**
   *
   * 预算满时的正确答案是"这次打开仍然接管，只是根本没起进程"——接管本来就不起子进程。
   * 排在预算之后的话，模型收到的是「子进程预算已满，稍后重试」，而它要重试的是一条
   * 它本来就不必执行的命令；用户那边则是网页始终没出现。
   *
   * 这条判据只有在预算已满时才分得开：预算没满时两种次序给出同一个结果
   * （变异检验实测，把接管挪到预算之后红 0 条）。
   */
  it('子进程预算已满时，这次打开仍然被接管', async () => {
    const { decision, seen } = await fireOpen(OPEN_LOCAL, { maxSubprocesses: 0 });

    expect(decision.kind === 'substitute' && decision.result.ok).toBe(true);
    expect(seen.some((envelope) => envelope.type === 'preview')).toBe(true);
  });

  it('串联命令照旧执行', async () => {
    const { decision, ran } = await fireOpen(`${OPEN_LOCAL} && echo done`);

    expect([decision.kind, ran]).toEqual(['proceed', true]);
  });
});
