/**
 * **被认领会话的权限申请（`PluginSessionControl.askPermission`）穿过真实宿主。**
 *
 * 夹具是两个中性示例插件（甲、乙），平台不认识它们：断言落在待答名单、闸门结局与两本审计账上。
 *
 * - 出卡给「允许一次」与（目标稳定时）「本次任务期间」，选过后同一目标的申请直接放行；请求方的
 *   插件标识由端口身份盖章，命令目标的 shell 按系统填写；
 * - 宿主长期允许规则与自主模式不代放行；只读执行方与无人值守不出卡，照样入账；
 * - 超时、撤回、收回认领都把卡片收掉，迟到的点击回 false；
 * - 放行落定后归属或插件这一代不再成立，改判取消并追加更正。
 */
import { createHash } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_APPROVAL_TIMEOUT_MS,
  openSessionContext,
  type PermissionRequest,
  type SecurityAuditEvent,
} from '@topos/core';
import type { PluginPermissionRequest } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';
import {
  PluginSessionNotOwnedError,
  createPluginSessionControl,
  recordSessionClaim,
  releaseSessionClaim,
} from '@/plugin-session-control.js';

import { openWorkspace, withHost } from './support.js';

const MINE = { id: '@fixture/mine', version: '1.0.0', generation: 1 };
const OTHER = { id: '@fixture/other', version: '1.0.0', generation: 1 };
const SESSION = { sessionId: 's1', workspaceId: 'w1' };
const COMMAND = 'touch ../outside.txt';
const SYSTEM_SHELL = process.platform === 'win32' ? 'powershell' : 'bash';

function requestOf(overrides: Partial<PluginPermissionRequest> = {}): PluginPermissionRequest {
  return {
    callId: 'native-1',
    toolName: '执行命令',
    input: { command: COMMAND },
    violation: {
      kind: 'command.exact',
      // 执行方自报的 shell 不作数：宿主按系统填写。
      shell: SYSTEM_SHELL === 'bash' ? 'powershell' : 'bash',
      command: COMMAND,
      cwd: '/ws',
      sandboxMode: 'workspace-write',
    },
    sandboxMode: 'workspace-write',
    requester: { name: '示例执行方甲', product: 'seed-a' },
    category: 'command',
    ...overrides,
  };
}

async function prepared(host: ToposHost) {
  await openWorkspace(host);
  await host.createSession('s1', 'w1');
  vi.spyOn(host, 'emitFrame').mockImplementation(() => undefined);
  const mine = createPluginSessionControl(host, MINE);
  mine.adopt(SESSION);
  return mine;
}

function pending(host: ToposHost): readonly PermissionRequest[] {
  return host.requests
    .list('s1')
    .flatMap(({ request }) => (request.type === 'permission' ? [request] : []));
}

async function parked(host: ToposHost, count = 1) {
  await vi.waitFor(() => expect(host.requests.list('s1')).toHaveLength(count));
  return host.requests.list('s1');
}

function allowOnce(host: ToposHost, id: string): boolean {
  const request = host.requests.get(id)?.request as PermissionRequest;
  return host.answerRequest('s1', id, {
    type: 'permission',
    decision: 'allowed-once',
    candidateId: request.candidates?.[0]?.id ?? 'missing',
  });
}

async function auditOf(host: ToposHost): Promise<readonly SecurityAuditEvent[]> {
  return [...(await host.security.audit.query()).items].sort((a, b) => a.at - b.at);
}

async function sessionApprovals(host: ToposHost): Promise<readonly string[]> {
  const workspace = await host.workspaceOf('w1');
  const context = openSessionContext(workspace, { sessionId: 's1' });
  const types: string[] = [];
  for await (const record of context.log.read()) {
    if (record.value.type.startsWith('approval.')) {
      types.push(record.value.type);
    }
  }
  await context.dispose();
  return types;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('出卡与放行', () => {
  it('出允许一次与本次任务期间，请求方由端口盖章，放行后两本账与执行记录都在', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const spoofed = { ...requestOf().requester, owner: '@fixture/spoofed' };

      const answer = mine.askPermission(SESSION, requestOf({ requester: spoofed }));
      const [slot] = await parked(host);
      const card = pending(host)[0]!;

      expect(card.candidates?.map(({ action, scope }) => ({ action, scope }))).toEqual([
        { action: 'allow', scope: 'call' },
        { action: 'allow', scope: 'session' },
      ]);
      expect(card.userOnce).toBeUndefined();
      expect(card.requester).toEqual({
        name: '示例执行方甲',
        product: 'seed-a',
        owner: MINE.id,
      });
      expect(card.category).toBe('command');
      expect(card.violation).toMatchObject({ kind: 'command.exact', shell: SYSTEM_SHELL });
      expect(card.approvalMode).toBe('standard');
      expect(host.sessions.require('s1').phase).toBe('needs-input');

      expect(allowOnce(host, slot!.id)).toBe(true);
      const reply = await answer;

      expect(reply).toMatchObject({
        decision: 'allowed-once',
        scope: 'call',
        input: { command: COMMAND },
      });
      await expect(reply.recordExecution({ ok: true, exitCode: 0 })).resolves.toBe('recorded');
      await expect(reply.recordExecution({ ok: true })).resolves.toBe('not-required');
      const audit = await auditOf(host);
      expect(audit.map((event) => [event.type, event.decision, event.requester?.owner])).toEqual([
        ['approval.requested', undefined, MINE.id],
        ['approval.resolved', 'approved', MINE.id],
        ['execution.resolved', undefined, MINE.id],
      ]);
      expect(await sessionApprovals(host)).toEqual(['approval.requested', 'approval.resolved']);
      expect(host.requests.list('s1')).toEqual([]);
    });
  });

  it('取消审批：结局取消，卡片收掉，执行记录不写', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const answer = mine.askPermission(SESSION, requestOf());
      const [slot] = await parked(host);

      host.answerRequest('s1', slot!.id, { type: 'permission', decision: 'cancelled' });
      const reply = await answer;

      expect(reply.decision).toBe('cancelled');
      await expect(reply.recordExecution({ ok: true })).resolves.toBe('not-required');
      expect(host.requests.list('s1')).toEqual([]);
    });
  });

  it('选本次任务期间：答复范围为本会话；同一命令的下一次申请直接放行、不出卡', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const first = mine.askPermission(SESSION, requestOf());
      const [slot] = await parked(host);
      const session = pending(host)[0]!.candidates!.find(({ scope }) => scope === 'session')!;
      host.answerRequest('s1', slot!.id, {
        type: 'permission',
        decision: 'allowed-once',
        candidateId: session.id,
      });
      await expect(first).resolves.toMatchObject({ decision: 'allowed-once', scope: 'session' });

      const again = await mine.askPermission(SESSION, requestOf({ callId: 'native-2' }));

      expect(again).toMatchObject({ decision: 'allowed-once', scope: 'session' });
      expect(host.requests.list('s1')).toEqual([]);
      // 换一条命令不在授权范围内，照常出卡。
      const changed = 'rm -rf ../outside';
      const other = mine.askPermission(
        SESSION,
        requestOf({
          callId: 'native-3',
          input: { command: changed },
          violation: {
            kind: 'command.exact',
            shell: SYSTEM_SHELL,
            command: changed,
            cwd: '/ws',
            sandboxMode: 'workspace-write',
          },
        }),
      );
      const [next] = await parked(host);
      host.answerRequest('s1', next!.id, { type: 'permission', decision: 'cancelled' });
      await expect(other).resolves.toMatchObject({ decision: 'cancelled' });
    });
  });

  it('写入类目标（逐次入参摘要）只出允许一次', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const answer = mine.askPermission(
        SESSION,
        requestOf({
          input: { itemId: 'item-1' },
          category: 'file-write',
          toolName: '写入文件',
          violation: { kind: 'tool.side-effect', tool: '写入文件', effect: 'write' },
        }),
      );
      const [slot] = await parked(host);
      expect(pending(host)[0]!.candidates!.map(({ scope }) => scope)).toEqual(['call']);
      host.answerRequest('s1', slot!.id, { type: 'permission', decision: 'cancelled' });
      await answer;
    });
  });

  it('选工作区范围判串台', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const answer = mine.askPermission(SESSION, requestOf());
      const [slot] = await parked(host);
      const allow = pending(host)[0]!.candidates![0]!.id;

      host.answerRequest('s1', slot!.id, {
        type: 'permission',
        decision: 'allowed-once',
        candidateId: allow.replace(':allow:call', ':allow:workspace'),
      });

      await expect(answer).resolves.toMatchObject({ decision: 'rejected', cause: 'mismatched' });
    });
  });
});

describe('宿主策略只收紧、不代放行', () => {
  it('工作区长期允许规则命中、审批模式为自主：仍然出卡', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      await host.security.writeSettings('w1', 'workspace', { mode: 'autonomous' });
      await host.security.saveRule(
        {
          id: 'standing',
          scope: 'workspace',
          effect: 'allow',
          enabled: true,
          createdAt: '2026-12-01T00:00:00Z',
          matcher: {
            kind: 'command',
            shell: SYSTEM_SHELL,
            cwd: '/ws',
            sandboxMode: 'workspace-write',
            commandHash: createHash('sha256').update(COMMAND).digest('hex'),
          },
        },
        'w1',
      );

      const answer = mine.askPermission(SESSION, requestOf());
      const [slot] = await parked(host);
      host.answerRequest('s1', slot!.id, { type: 'permission', decision: 'cancelled' });

      await expect(answer).resolves.toMatchObject({ decision: 'cancelled' });
    });
  });

  it('只读执行方：直接拒绝，不出卡，审计照记', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);

      const reply = await mine.askPermission(SESSION, requestOf({ sandboxMode: 'read-only' }));

      expect(reply).toMatchObject({ decision: 'rejected', cause: 'not-required' });
      expect(host.emitFrame).not.toHaveBeenCalled();
      expect((await auditOf(host)).map((event) => [event.type, event.decisionSource])).toEqual([
        ['approval.requested', undefined],
        ['approval.resolved', 'mode-policy'],
      ]);
    });
  });

  it('无人值守：判不可用，不出卡', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);

      await expect(
        mine.askPermission(SESSION, requestOf(), { unattended: true }),
      ).resolves.toMatchObject({ decision: 'unavailable', cause: 'no-channel' });
      expect(host.emitFrame).not.toHaveBeenCalled();
    });
  });

  it('缺越界、身份或类别：当场拒绝，不出卡、不入账', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);

      await expect(
        mine.askPermission(SESSION, requestOf({ violation: undefined as never })),
      ).rejects.toBeInstanceOf(TypeError);
      await expect(
        mine.askPermission(SESSION, requestOf({ requester: { name: '' } })),
      ).rejects.toBeInstanceOf(TypeError);
      await expect(
        mine.askPermission(SESSION, requestOf({ category: 'unlisted' as never })),
      ).rejects.toBeInstanceOf(TypeError);
      expect(host.emitFrame).not.toHaveBeenCalled();
      expect(await auditOf(host)).toEqual([]);
    });
  });

  it('别的插件不能替这条会话申请', async () => {
    await withHost(async (host) => {
      await prepared(host);
      const other = createPluginSessionControl(host, OTHER);

      await expect(other.askPermission(SESSION, requestOf())).rejects.toBeInstanceOf(
        PluginSessionNotOwnedError,
      );
      expect(host.emitFrame).not.toHaveBeenCalled();
    });
  });
});

describe('收卡', () => {
  it('超时按拒绝结算，卡片收掉，迟到的点击回 false', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const answer = mine.askPermission(SESSION, requestOf());
      const [slot] = await parked(host);

      await vi.advanceTimersByTimeAsync(DEFAULT_APPROVAL_TIMEOUT_MS);

      await expect(answer).resolves.toMatchObject({ decision: 'rejected', cause: 'timeout' });
      expect(host.requests.list('s1')).toEqual([]);
      expect(
        host.answerRequest('s1', slot!.id, { type: 'permission', decision: 'allowed-once' }),
      ).toBe(false);
    });
  });

  it('插件撤回：卡片收掉、结局取消；排队中撤回的轮到时不出卡', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const first = new AbortController();
      const second = new AbortController();
      const one = mine.askPermission(SESSION, requestOf(), { signal: first.signal });
      const two = mine.askPermission(SESSION, requestOf({ callId: 'native-2' }), {
        signal: second.signal,
      });
      await parked(host);
      expect(pending(host).map((card) => card.callId)).toEqual(['native-1']);

      second.abort();
      first.abort();

      await expect(one).resolves.toMatchObject({ decision: 'cancelled', cause: 'aborted' });
      await expect(two).resolves.toMatchObject({ decision: 'cancelled', cause: 'aborted' });
      expect(host.requests.list('s1')).toEqual([]);
      expect(host.emitFrame).toHaveBeenCalledTimes(1);
    });
  });

  it('同一会话两条申请串行出卡', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const one = mine.askPermission(SESSION, requestOf());
      const two = mine.askPermission(SESSION, requestOf({ callId: 'native-2' }));
      const [first] = await parked(host);
      expect(pending(host).map((card) => card.callId)).toEqual(['native-1']);

      host.answerRequest('s1', first!.id, { type: 'permission', decision: 'cancelled' });
      await one;
      const [second] = await parked(host);
      expect(pending(host).map((card) => card.callId)).toEqual(['native-2']);
      host.answerRequest('s1', second!.id, { type: 'permission', decision: 'cancelled' });

      await expect(two).resolves.toMatchObject({ decision: 'cancelled' });
    });
  });

  it('收回认领：停着的审批以取消结算，待答名单清空', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const answer = mine.askPermission(SESSION, requestOf());
      await parked(host);

      releaseSessionClaim(host, 's1');
      // 收回当场就撤卡：紧随其后的相位广播不能再带着一张没人接的审批。
      expect(host.requests.list('s1')).toEqual([]);

      await expect(answer).resolves.toMatchObject({ decision: 'cancelled' });
    });
  });
});

describe('放行后复核', () => {
  it('放行与返回之间会话被别的插件接走：结局取消，账上最后一条也是取消', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const answer = mine.askPermission(SESSION, requestOf());
      const [slot] = await parked(host);

      allowOnce(host, slot!.id);
      recordSessionClaim(host, 's1', OTHER.id);

      await expect(answer).resolves.toMatchObject({ decision: 'cancelled', cause: 'aborted' });
      const resolved = (await auditOf(host)).filter((event) => event.type === 'approval.resolved');
      expect(resolved.at(-1)?.decision).toBe('cancelled');
    });
  });

  it('放行之后插件这一代不再活跃：改判取消，原裁决保留并追加更正', async () => {
    // 只把「这一代是否在运行」这一格换成可控的：排空回调不触发，撤回信号也就不响，
    // 拦下这次放行的只能是复核里的代际那一条。
    const real = createPluginContributionRegistry();
    let inactive = false;
    const registry = {
      ...real,
      generationState: () => (inactive ? ('draining' as const) : ('active' as const)),
    };
    await withHost(
      async (host) => {
        const mine = await prepared(host);
        const answer = mine.askPermission(SESSION, requestOf());
        const [slot] = await parked(host);

        allowOnce(host, slot!.id);
        inactive = true;

        await expect(answer).resolves.toMatchObject({ decision: 'cancelled', cause: 'aborted' });
        const resolved = (await auditOf(host)).filter(
          (event) => event.type === 'approval.resolved',
        );
        expect(resolved.map((event) => event.decision)).toEqual(['approved', 'cancelled']);
      },
      { pluginContributions: registry },
    );
  });
});
