/**
 * 能力块的控制面：**列出来、拨一下**。
 *
 * 与 `plugin.*` 那四条**刻意分开的命名空间**：两类插件的极性、装载方式与「停用」的
 * 后果都不一样（内核级插件缺省不加载、批一次即不可逆；能力块缺省全开、拨掉了拨得回来）。
 * 合成一条方法就得让客户端在同一张表里记住
 * 「这一半是白名单、那一半是黑名单」——本仓为「同一件事两份语义」吃过亏。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { readDisabledCapabilities } from '@/capability-state.js';

import { withHost } from './support.js';

interface CapabilityRowShape {
  readonly id: string;
  readonly packageName: string;
  readonly enabled: boolean;
  readonly pinned?: string;
  readonly lockedBy?: string;
  readonly blockedBy?: string;
}

async function list(host: Parameters<typeof dispatchControl>[0]): Promise<CapabilityRowShape[]> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'capability.list' });
  if (!('result' in reply)) {
    throw new Error('capability.list 没有回结果');
  }
  return reply.result as CapabilityRowShape[];
}

function rowOf(rows: readonly CapabilityRowShape[], id: string): CapabilityRowShape {
  const found = rows.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`清单里没有 ${id}`);
  }
  return found;
}

describe('capability.list / capability.set', () => {
  it('停用 Agent 运行时后拒绝直接发送 @ 外部 Agent 指令', async () => {
    await withHost(async (host) => {
      await host.createWorkspace('workspace', '工作空间');
      host.selectWorkspace('workspace');
      await host.createSession('session', 'workspace');
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'capability.set',
        params: { id: 'external-agent', enabled: false },
      });
      await expect(host.submit('session', '@agent{codex} 执行检查', 'read-only')).rejects.toThrow(
        'Agent 运行时插件已停用',
      );
    });
  });
  it('十八块全列出来，缺省全开', async () => {
    await withHost(async (host) => {
      const rows = await list(host);

      expect(rows.map((one) => one.id).sort()).toEqual([
        'app-theme',
        'artifact',
        'automation',
        'connectors',
        'context',
        'desktop-pet',
        'external-agent',
        'image-generation',
        'image-understanding',
        'mcp',
        'memory',
        'skill',
        'subagent',
        'team',
        'trajectory',
        'wiki',
        'work',
        'workflow',
      ]);
      expect(rows.every((one) => one.enabled)).toBe(true);
    });
  });

  it('拨掉一块之后回执与盘上的偏好一致，再列一次仍然是关的', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'capability.set',
        params: { id: 'subagent', enabled: false },
      });

      expect('result' in reply && (reply.result as CapabilityRowShape[]).length).toBe(18);
      expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual(['subagent']);
      expect(rowOf(await list(host), 'subagent').enabled).toBe(false);
    });
  });

  /**
   * **回执给的是整张表，不是被点的那一行。** 停用一块会带着别的块一起变
   * （地基那条），只回一行的话界面上另外三块要等到下次刷新才跟上——而在那之前
   * 用户看到的是一份自相矛盾的表。
   */
  it('停用工作项时回执里依赖它的那三块当场变成关着，且说得出被谁带的', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'capability.set',
        params: { id: 'work', enabled: false },
      });
      const rows = ('result' in reply ? reply.result : []) as CapabilityRowShape[];

      for (const id of ['subagent', 'team', 'workflow', 'external-agent']) {
        expect(rowOf(rows, id).enabled).toBe(false);
        expect(rowOf(rows, id).blockedBy).toBe('work');
      }
      expect(rowOf(rows, 'memory').enabled).toBe(true);
    });
  });

  it('钉死的那几块拨不动，且拒绝时说得出理由——不是静默无视', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 4,
        method: 'capability.set',
        params: { id: 'memory', enabled: false },
      });

      expect('error' in reply && reply.error.message.length > 0).toBe(true);
      expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);
    });
  });

  it('环境变量锁住的那一档拨不动——那是部署方的决定，界面改不了', async () => {
    await withHost(
      async (host) => {
        expect(rowOf(await list(host), 'subagent').lockedBy).toBe('TOPOS_SUBAGENT');
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 5,
          method: 'capability.set',
          params: { id: 'subagent', enabled: true },
        });

        expect('error' in reply).toBe(true);
      },
      { env: { TOPOS_SUBAGENT: '0' } },
    );
  });

  /**
   * **`TOPOS_TEAM` 是团队名，不是开关。** 一台点名带队的机器上，团队这一块照样
   * 拨得动——把它当成一道环境锁的后果是：用户在界面上再也关不掉团队，
   * 而界面给出的理由（"由环境变量 TOPOS_TEAM 决定"）是一句假话。
   */
  it('点名了团队的机器上，团队这一块照样拨得动', async () => {
    await withHost(
      async (host) => {
        expect(rowOf(await list(host), 'team').lockedBy).toBeUndefined();
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 7,
          method: 'capability.set',
          params: { id: 'team', enabled: false },
        });

        expect('result' in reply).toBe(true);
        expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual(['team']);
      },
      { env: { TOPOS_TEAM: 'research-brief' } },
    );
  });

  it('不认识的标识当场拒绝，不写盘', async () => {
    await withHost(async (host) => {
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 6,
        method: 'capability.set',
        params: { id: 'nope', enabled: false },
      });

      expect('error' in reply).toBe(true);
      expect([...(await readDisabledCapabilities(host.process.docs))]).toEqual([]);
    });
  });
});
