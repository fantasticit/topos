/**
 * 会话输入认领（U19）穿过真实 Host：合成插件按自己的身份认领、汇报与接管队列，宿主不认识
 * 任何一个。断言一律落在账本上——主模型有没有被调用、平台队列与认领者队列各动了没有、
 * 别人的端口能不能改这条会话。
 */
import { describe, expect, it, vi } from 'vitest';

import type { InputRequest, PermissionRequest } from '@topos/core';
import {
  sessionInputContribution,
  type PluginIdentity,
  type PluginLifecycleContribution,
  type PluginSessionControl,
  type PluginSessionInputClaim,
  type PluginSessionInputContext,
  type PluginSessionInputContribution,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { createPluginAgentAccess } from '@/plugin-agent-access.js';
import type { QueuedInput, RunSubmit } from '@/types.js';

import { provisionModel, withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const ONE: PluginIdentity = { id: '@fixture/claim-one', version: '0.0.1', generation: 1 };
const TWO: PluginIdentity = { id: '@fixture/claim-two', version: '0.0.1', generation: 1 };
const CATALOG = syntheticPluginCatalog(
  [ONE, TWO].map((plugin) =>
    syntheticPluginManifest({ id: plugin.id, key: plugin.id.split('/')[1]! }),
  ),
);
const SESSION = { sessionId: 's1', workspaceId: 'w1' };

type Claim = (context: PluginSessionInputContext) => PluginSessionInputClaim;

function fixture() {
  const registry = createPluginContributionRegistry();
  const controls = new Map<string, PluginSessionControl>();
  const seen = new Map<string, PluginSessionInputContext[]>();
  const acts = new Map<string, unknown[][]>();
  const install = (plugin: PluginIdentity, claim: Claim, withQueue = false) => {
    const lifecycle: PluginLifecycleContribution = {
      openUser(context) {
        if (context.sessionControl !== undefined) {
          controls.set(plugin.id, context.sessionControl);
        }
        return { close() {} };
      },
    };
    const contribution: PluginSessionInputContribution = sessionInputContribution({
      async claim(context) {
        seen.set(plugin.id, [...(seen.get(plugin.id) ?? []), context]);
        return claim(context);
      },
      ...(withQueue
        ? {
            queue: {
              async act(...args: unknown[]) {
                acts.set(plugin.id, [...(acts.get(plugin.id) ?? []), args]);
                return { ok: true, by: plugin.id };
              },
            },
          }
        : {}),
    });
    registry.register(plugin, 'lifecycle', 'main', lifecycle);
    return registry.register(plugin, 'session-input', 'main', contribution);
  };
  return { registry, controls, seen, acts, install };
}

function recordingDriver() {
  const calls: RunSubmit[] = [];
  return { calls, driver: async (_host: ToposHost, submit: RunSubmit) => void calls.push(submit) };
}

async function prepared(host: ToposHost): Promise<void> {
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await provisionModel(host);
  await host.createSession('s1', 'w1');
}

const unclaimed: Claim = () => ({ kind: 'unclaimed' });

describe('会话输入认领穿过真实 Host', () => {
  it('目录里没有认领者：直达主模型', async () => {
    const { registry } = fixture();
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await host.submit('s1', '你好', 'read-only');
        expect(model.calls.map((call) => call.text)).toEqual(['你好']);
      },
      { driver: model.driver, pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('插件提交的输入被认领时无需配置默认模型', async () => {
    const { registry, install } = fixture();
    const start = vi.fn();
    install(ONE, () => ({ kind: 'claimed', start }));
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await host.createWorkspace('w1', 'w1');
        await host.createSession('s1', 'w1');
        await createPluginAgentAccess(host).submit({
          ...SESSION,
          text: '认领输入',
          sandboxMode: 'read-only',
        });
        expect(start).toHaveBeenCalledTimes(1);
        expect(model.calls).toEqual([]);
      },
      { driver: model.driver, pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('两个插件都认领：整句拒收，主模型与两边的 start 都没被调用', async () => {
    const { registry, install } = fixture();
    const starts = [vi.fn(), vi.fn()];
    install(ONE, () => ({ kind: 'claimed', start: starts[0]! }));
    install(TWO, () => ({ kind: 'claimed', start: starts[1]! }));
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await expect(host.submit('s1', '一句话', 'read-only')).rejects.toMatchObject({
          code: 'DUPLICATE_SESSION_INPUT_CLAIM',
        });
        expect(model.calls).toEqual([]);
        expect(starts.every((start) => start.mock.calls.length === 0)).toBe(true);
        expect(host.sessions.require('s1').phase).toBe('idle');
      },
      { driver: model.driver, pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('认领者抛错原样抛给提交方，不回落主模型', async () => {
    const { registry, install } = fixture();
    install(ONE, () => {
      throw new Error('CLAIM_FAILED');
    });
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await expect(host.submit('s1', '一句话', 'read-only')).rejects.toThrow('CLAIM_FAILED');
        expect(model.calls).toEqual([]);
      },
      { driver: model.driver, pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('附注只交给键名对应的插件；认领后平台回显、切 running 再 start', async () => {
    const { registry, install, seen } = fixture();
    const start = vi.fn();
    install(ONE, () => ({ kind: 'claimed', start }));
    install(TWO, unclaimed);
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        await host.submit(
          's1',
          '交给一号',
          'read-only',
          undefined,
          undefined,
          undefined,
          undefined,
          {
            [ONE.id]: { note: 'one' },
            [TWO.id]: { note: 'two' },
            '@fixture/absent': { note: 'nobody' },
          },
        );
        expect(seen.get(ONE.id)?.[0]?.input.annotation).toEqual({ note: 'one' });
        expect(seen.get(TWO.id)?.[0]?.input.annotation).toEqual({ note: 'two' });
        expect(JSON.stringify(seen.get(ONE.id))).not.toContain('nobody');
        expect(start).toHaveBeenCalledTimes(1);
        expect(host.sessions.require('s1').phase).toBe('running');
        expect(JSON.stringify(host.sessions.framesAfter('s1', 0))).toContain('交给一号');
        expect(model.calls).toEqual([]);
      },
      { driver: model.driver, pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('交平台排队的一句：放行时再问，排队状态只交回排队的那个插件', async () => {
    const { registry, install, seen } = fixture();
    const start = vi.fn();
    install(ONE, (context) =>
      context.fromQueue ? { kind: 'claimed', start } : { kind: 'queued', state: { step: 1 } },
    );
    install(TWO, unclaimed);
    await withHost(
      async (host) => {
        await prepared(host);
        await host.submit('s1', '稍后执行', 'read-only');
        // 队列快照是活引用：先拷一份再清队，模拟泵认领出队。
        const queued = [...host.sessions.queueOf('s1')];
        expect(queued.map((item) => item.text)).toEqual(['稍后执行']);
        host.sessions.clearQueue('s1');
        await host.resumeQueued('s1', queued[0] as QueuedInput);
        expect(seen.get(ONE.id)?.[1]).toMatchObject({
          fromQueue: true,
          input: { state: { step: 1 } },
        });
        expect(seen.get(TWO.id)?.[1]?.input).not.toHaveProperty('state');
        expect(start).toHaveBeenCalledTimes(1);
      },
      { pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('撤销之后不再认领：同一句交给主模型', async () => {
    const { registry, install } = fixture();
    const revoke = install(ONE, () => ({ kind: 'claimed', start: () => {} }));
    const model = recordingDriver();
    await withHost(
      async (host) => {
        await prepared(host);
        revoke();
        await host.submit('s1', '没人接手', 'read-only');
        expect(model.calls.map((call) => call.text)).toEqual(['没人接手']);
      },
      { driver: model.driver, pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });
});

describe('会话控制只对认领者生效', () => {
  async function claimedByOne(host: ToposHost, controls: Map<string, PluginSessionControl>) {
    await prepared(host);
    await host.submit('s1', '交给一号', 'read-only');
    return { one: controls.get(ONE.id)!, two: controls.get(TWO.id)! };
  }

  it('非认领者改相位、提问、发布队列、接管一律拒绝；认领者照常', async () => {
    const { registry, install, controls } = fixture();
    install(ONE, () => ({ kind: 'claimed', start: () => {} }));
    install(TWO, unclaimed);
    await withHost(
      async (host) => {
        const { one, two } = await claimedByOne(host, controls);
        const notOwned = expect.objectContaining({ code: 'PLUGIN_SESSION_NOT_OWNED' });
        expect(() => two.setPhase(SESSION, 'idle')).toThrow(notOwned);
        expect(() => two.publishQueue(SESSION, [])).toThrow(notOwned);
        expect(() => two.settled(SESSION)).toThrow(notOwned);
        expect(() => two.onStop(SESSION, () => {})).toThrow(notOwned);
        expect(() => two.adopt(SESSION)).toThrow(notOwned);
        await expect(
          two.ask(SESSION, { type: 'input', prompt: '确认' } as InputRequest),
        ).rejects.toMatchObject({ code: 'PLUGIN_SESSION_NOT_OWNED' });
        expect(two.owns(SESSION)).toBe(false);
        expect(host.sessions.require('s1').phase).toBe('running');

        one.setPhase(SESSION, 'needs-input');
        expect(host.sessions.require('s1').phase).toBe('needs-input');
        await one.settled(SESSION);
        expect(one.owns(SESSION)).toBe(false);
        expect(() => one.setPhase(SESSION, 'idle')).toThrow(notOwned);
      },
      { pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('队列控制面只转给发布着快照的认领者；别的插件声明了队列也拿不到', async () => {
    const { registry, install, controls, acts } = fixture();
    // 认领者排在注册顺序的后面：转错人（转给先声明队列的那个）在这里看得出来。
    install(ONE, unclaimed, true);
    install(TWO, () => ({ kind: 'claimed', start: () => {} }), true);
    let current: ToposHost | undefined;
    const request = (method: string, params: Record<string, unknown>) =>
      dispatchControl(current!, { jsonrpc: '2.0', id: method, method, params });
    await withHost(
      async (host) => {
        current = host;
        await prepared(host);
        await host.submit('s1', '交给二号', 'read-only');
        const claimant = controls.get(TWO.id)!;
        // 认领了但没发布快照：仍是平台队列。
        await expect(
          request('session.queue.reorder', { sessionId: 's1', ids: ['x'] }),
        ).resolves.toMatchObject({ result: { ok: true } });
        expect(acts.size).toBe(0);

        claimant.publishQueue(SESSION, [{ id: 'q1', text: '认领者自己的队', at: 1 }]);
        await expect(
          request('session.queue.remove', { sessionId: 's1', id: 'q1' }),
        ).resolves.toMatchObject({ result: { ok: true, by: TWO.id } });
        expect(acts.get(TWO.id)?.[0]?.slice(0, 3)).toEqual([SESSION, 'remove', { id: 'q1' }]);
        expect(acts.has(ONE.id)).toBe(false);
        await expect(
          request('session.queue.discard', { sessionId: 's1', id: 'q1' }),
        ).resolves.toHaveProperty('error');

        claimant.publishQueue(SESSION, undefined);
        await expect(
          request('session.queue.remove', { sessionId: 's1', id: 'q1' }),
        ).resolves.toMatchObject({ result: { ok: false, reason: 'not-found' } });
        expect(acts.get(TWO.id)).toHaveLength(1);
      },
      { pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('认领者这一代排空：会话交还平台，相位落回 idle，旧端口被拒', async () => {
    const { registry, install, controls } = fixture();
    install(ONE, () => ({ kind: 'claimed', start: () => {} }));
    await withHost(
      async (host) => {
        const { one } = await claimedByOne(host, controls);
        one.publishQueue(SESSION, [{ id: 'q1', text: '认领者自己的队', at: 1 }]);
        await registry.drain(ONE);
        expect(host.sessions.require('s1').phase).toBe('idle');
        expect(() => one.owns(SESSION)).toThrow(
          expect.objectContaining({ code: 'PLUGIN_SESSION_CONTROL_UNAVAILABLE' }),
        );
        await expect(
          dispatchControl(host, {
            jsonrpc: '2.0',
            id: 1,
            method: 'session.queue.remove',
            params: { sessionId: 's1', id: 'q1' },
          }),
        ).resolves.toMatchObject({ result: { ok: false, reason: 'not-found' } });
      },
      { pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });
});

describe('认领者申请越界权限穿过真实组合根', () => {
  const PERMISSION = {
    callId: 'native-1',
    toolName: '执行命令',
    input: { command: 'touch ../outside.txt' },
    violation: { kind: 'network.egress' as const, host: 'localhost' },
    sandboxMode: 'workspace-write' as const,
    requester: { name: '示例执行方甲', product: 'seed-a' },
    category: 'network' as const,
  };
  const answer = (host: ToposHost, params: Record<string, unknown>) =>
    dispatchControl(host, { jsonrpc: '2.0', id: 'answer', method: 'session.answer', params });
  async function claimedByOne(host: ToposHost, controls: Map<string, PluginSessionControl>) {
    await prepared(host);
    await host.submit('s1', '交给一号', 'read-only');
    return { one: controls.get(ONE.id)! };
  }

  it('生命周期端口出卡，控制面作答放行，中央审计带宿主盖章的请求方', async () => {
    const { registry, install, controls } = fixture();
    install(ONE, () => ({ kind: 'claimed', start: () => {} }));
    await withHost(
      async (host) => {
        const { one } = await claimedByOne(host, controls);
        const reply = one.askPermission(SESSION, PERMISSION);
        await vi.waitFor(() => expect(host.requests.list('s1')).toHaveLength(1));
        const [slot] = host.requests.list('s1');
        const card = slot!.request as PermissionRequest;
        expect(card.requester?.owner).toBe(ONE.id);
        expect(card.category).toBe('network');

        await expect(
          answer(host, {
            sessionId: 's1',
            approvalId: slot!.id,
            decision: 'allowed-once',
            candidateId: card.candidates?.[0]?.id,
          }),
        ).resolves.toMatchObject({ result: { ok: true } });

        await expect(reply).resolves.toMatchObject({ decision: 'allowed-once' });
        const audit = (await host.security.audit.query()).items;
        expect(audit.map((event) => event.requester?.owner)).toEqual([ONE.id, ONE.id]);
      },
      { pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });

  it('卡片停着时认领者这一代排空：以取消结算，卡片收掉，迟到的作答回 false，旧端口被拒', async () => {
    const { registry, install, controls } = fixture();
    install(ONE, () => ({ kind: 'claimed', start: () => {} }));
    await withHost(
      async (host) => {
        const { one } = await claimedByOne(host, controls);
        const reply = one.askPermission(SESSION, PERMISSION);
        await vi.waitFor(() => expect(host.requests.list('s1')).toHaveLength(1));
        const [slot] = host.requests.list('s1');

        await registry.drain(ONE);

        await expect(reply).resolves.toMatchObject({ decision: 'cancelled' });
        expect(host.requests.list('s1')).toEqual([]);
        await expect(
          answer(host, { sessionId: 's1', approvalId: slot!.id, decision: 'allowed-once' }),
        ).resolves.toMatchObject({ result: { ok: false } });
        expect(() => one.askPermission(SESSION, PERMISSION)).toThrow(
          expect.objectContaining({ code: 'PLUGIN_SESSION_CONTROL_UNAVAILABLE' }),
        );
      },
      { pluginContributions: registry, pluginCatalog: CATALOG },
    );
  });
});
