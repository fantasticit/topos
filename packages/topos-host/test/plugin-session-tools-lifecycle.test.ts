/**
 * **会话工具访问的收场：取消、超时、串行出卡、认领收回与代次复核。**
 *
 * 夹具与 `plugin-session-tools.test.ts` 同一份。断言落在调用结局、工具的执行次数、待答名单
 * 与运行作用域的开关次数上。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APPROVAL_TIMEOUT_MS } from '@topos/core';

import { releaseSessionClaim } from '@/plugin-session-control.js';

import {
  ACCESS,
  CLAIMER,
  GATED_TOOL,
  SESSION,
  WAITING_TOOL,
  allow,
  callOptions,
  claimed,
  hostOptions,
  parked,
  pending,
  toolAccessFixture,
} from '@test/plugin-session-tools-support.js';
import { withHost } from '@test/support.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('取消传回调用方', () => {
  it('用户停止：等审批的调用以取消结算，卡片撤下；之后再调用照常出卡', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      control.onStop(SESSION, () => undefined);
      const access = control.tools(SESSION, ACCESS);
      const waiting = access.call(GATED_TOOL, {}, callOptions('native-1'));
      await parked(host);

      host.interruptSession('s1');

      await expect(waiting).resolves.toMatchObject({ status: 'cancelled' });
      expect(host.requests.list('s1')).toEqual([]);
      expect(fixture.executed).toEqual([]);

      const next = access.call(GATED_TOOL, {}, callOptions('native-2'));
      const [slot] = await parked(host);
      expect(allow(host, slot!.id)).toBe(true);
      await expect(next).resolves.toMatchObject({ status: 'ok' });
    }, hostOptions(fixture));
  });

  it('调用方撤回等审批的调用：结局取消，卡片撤下，工具不执行', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const withdrawn = new AbortController();
      const waiting = control
        .tools(SESSION, ACCESS)
        .call(GATED_TOOL, {}, callOptions('native-1', withdrawn.signal));
      await parked(host);

      withdrawn.abort();

      await expect(waiting).resolves.toMatchObject({ status: 'cancelled' });
      expect(host.requests.list('s1')).toEqual([]);
      expect(fixture.executed).toEqual([]);
    }, hostOptions(fixture));
  });

  it('调用方撤回执行中的调用：取消信号到了工具手里', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const withdrawn = new AbortController();
      const running = control
        .tools(SESSION, ACCESS)
        .call(WAITING_TOOL, {}, callOptions('native-1', withdrawn.signal));
      await vi.waitFor(() => expect(fixture.waiting.started).toBe(1));

      withdrawn.abort();

      await expect(running).resolves.toMatchObject({ status: 'cancelled' });
    }, hostOptions(fixture));
  });

  it('超时按拒绝结算，卡片撤下，迟到的点击不作数', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, ACCESS);
      await access.list();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const waiting = access.call(GATED_TOOL, {}, callOptions('native-1'));
      const [slot] = await parked(host);

      await vi.advanceTimersByTimeAsync(DEFAULT_APPROVAL_TIMEOUT_MS);

      await expect(waiting).resolves.toMatchObject({ status: 'rejected' });
      expect(host.requests.list('s1')).toEqual([]);
      expect(allow(host, slot!.id)).toBe(false);
      expect(fixture.executed).toEqual([]);
    }, hostOptions(fixture));
  });
});

describe('同一会话一次只出一张卡', () => {
  it('两次工具调用与一次越界申请同时发生：按到达顺序一张一张出', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, ACCESS);
      await access.list();
      const first = access.call(GATED_TOOL, {}, callOptions('native-1'));
      await parked(host);
      const second = access.call(GATED_TOOL, {}, callOptions('native-2'));
      const third = control.askPermission(SESSION, {
        callId: 'native-3',
        toolName: '示例动作',
        category: 'command',
        input: { command: 'touch ../outside.txt' },
        violation: {
          kind: 'command.exact',
          shell: 'bash',
          command: 'touch ../outside.txt',
          cwd: '/ws',
          sandboxMode: 'workspace-write',
        },
        sandboxMode: 'workspace-write',
        requester: ACCESS.requester,
      });
      const shown: string[] = [];

      // 后两个谁先排到取决于各自走到出卡那一步的先后；这里钉的是任何时刻只停着一张。
      for (let round = 0; round < 3; round += 1) {
        const [slot] = await parked(host);
        shown.push(pending(host)[0]!.callId ?? '');
        host.answerRequest('s1', slot!.id, { type: 'permission', decision: 'cancelled' });
        await vi.waitFor(() => expect(host.requests.get(slot!.id)).toBeUndefined());
      }
      await Promise.all([first, second, third]);

      expect(shown[0]).toBe('native-1');
      expect([...shown].sort()).toEqual(['native-1', 'native-2', 'native-3']);
      expect(host.requests.list('s1')).toEqual([]);
      expect(fixture.executed).toEqual([]);
    }, hostOptions(fixture));
  });
});

describe('认领收回之后端口失效', () => {
  it('收回认领：等着的调用以取消结算，运行作用域关闭；迟到的调用不执行，清单为空', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const access = control.tools(SESSION, ACCESS);
      const before = { ...fixture.runScopes };
      const waiting = access.call(GATED_TOOL, {}, callOptions('native-1'));
      await parked(host);
      expect(fixture.runScopes.opened - before.opened).toBe(1);

      releaseSessionClaim(host, 's1');

      // 收回当场撤卡：紧随其后的相位广播不能再带着一张没人接的审批。
      expect(host.requests.list('s1')).toEqual([]);
      await expect(waiting).resolves.toMatchObject({ status: 'cancelled' });
      await vi.waitFor(() =>
        expect(fixture.runScopes.closed - before.closed).toBe(
          fixture.runScopes.opened - before.opened,
        ),
      );

      const late = await access.call(GATED_TOOL, {}, callOptions('native-2'));
      expect(late.status).toBe('cancelled');
      expect(await access.list()).toEqual([]);
      expect(fixture.executed).toEqual([]);
      expect(host.requests.list('s1')).toEqual([]);
      // 没有为迟到的调用再开一份运行时。
      expect(fixture.runScopes.opened - before.opened).toBe(1);
    }, hostOptions(fixture));
  });

  it('放行与返回之间认领被收回：改判取消，工具不执行', async () => {
    const fixture = await toolAccessFixture();
    await withHost(async (host) => {
      const control = await claimed(host, fixture);
      const waiting = control.tools(SESSION, ACCESS).call(GATED_TOOL, {}, callOptions('native-1'));
      const [slot] = await parked(host);

      expect(allow(host, slot!.id)).toBe(true);
      releaseSessionClaim(host, 's1');

      await expect(waiting).resolves.toMatchObject({ status: 'cancelled' });
      expect(fixture.executed).toEqual([]);
    }, hostOptions(fixture));
  });

  it('放行之后插件这一代不再活跃：改判取消，工具不执行', async () => {
    // 只把「这一代是否在运行」这一格换成可控的：排空回调不触发，撤回信号也就不响，
    // 拦下这次放行的只能是复核里的代际那一条。
    const fixture = await toolAccessFixture();
    let inactive = false;
    const registry = {
      ...fixture.registry,
      generationState: (plugin: Parameters<typeof fixture.registry.generationState>[0]) =>
        inactive && plugin.id === CLAIMER.id
          ? ('draining' as const)
          : fixture.registry.generationState(plugin),
    };
    await withHost(
      async (host) => {
        const control = await claimed(host, fixture);
        const access = control.tools(SESSION, ACCESS);
        const waiting = access.call(GATED_TOOL, {}, callOptions('native-1'));
        const [slot] = await parked(host);

        expect(allow(host, slot!.id)).toBe(true);
        inactive = true;

        await expect(waiting).resolves.toMatchObject({ status: 'cancelled' });
        expect(fixture.executed).toEqual([]);
        expect(await access.list()).toEqual([]);
      },
      { ...hostOptions(fixture), pluginContributions: registry },
    );
  });
});
