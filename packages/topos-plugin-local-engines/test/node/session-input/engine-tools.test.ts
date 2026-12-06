/**
 * S4：引擎会话的执行方经平台会话控制端口取会话工具访问（`PluginSessionControl.tools`）。
 *
 * 端口只发给本插件认领的引擎会话：沙箱档取任务档位、请求方取引擎表、无人值守取这一句认领时记下
 * 的那一格；成员与召唤任务没有。调用结局翻成 MCP 工具结果；本插件收场时不挂住。
 */
import { describe, expect, it, vi } from 'vitest';

import type { PluginSessionControl, PluginSessionToolDescriptor } from '@topos/plugin-node-api';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import { createProviderPresentation } from '@/presentation.js';
import type { ExternalTask } from '@/task-types.js';
import { createExternalSessionInputContext } from '@/node/session-input/context.js';
import { engineToolsPort } from '@/node/session-input/engine-tools.js';

import {
  fakeToolAccess,
  fakeToolsEntry,
  platformText,
} from '@test/fixtures/engine/fake-tool-access.js';

const codex = externalEngineOf('codex')!;

const DESCRIPTORS: readonly PluginSessionToolDescriptor[] = [
  {
    name: 'page_open',
    description: '打开一个页面',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
    kind: 'fetch',
    presentation: { title: '打开页面', tone: 'blue', icon: 'globe' },
  },
];

const SESSION = { sessionId: 'engine-session', workspaceId: 'workspace' };

/** 一次调用的选项：原生调用标识加一个不会中止的取消信号。 */
const call = (callId: string) => ({ callId, signal: new AbortController().signal });

function task(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return {
    id: 'task-1',
    ...SESSION,
    ownerSessionId: SESSION.sessionId,
    profile: engineProfile(codex, 'gpt-5.5'),
    access: { level: 'workspace-write' },
    ...overrides,
  } as unknown as ExternalTask;
}

function rig(options: { owned?: boolean; unattended?: boolean } = {}) {
  const access = fakeToolAccess(DESCRIPTORS);
  const entry = fakeToolsEntry(access);
  const phases: string[] = [];
  const control = {
    owns: () => options.owned ?? true,
    setPhase: (_session: unknown, phase: string) => void phases.push(phase),
    tools: vi.fn((session, toolOptions) => {
      if (options.owned === false) {
        throw Object.assign(new Error('not owned'), { code: 'PLUGIN_SESSION_NOT_OWNED' });
      }
      return entry.tools(session, toolOptions);
    }),
  } as unknown as PluginSessionControl;
  const host = createExternalSessionInputContext({
    userId: 'local',
    docs: {} as never,
    control,
    files: undefined,
    runtime: () => {
      throw new Error('本用例不打开运行时');
    },
  });
  if (options.unattended !== undefined) {
    host.markUnattended(SESSION.sessionId, options.unattended);
  }
  return { host, access, entry, control, phases };
}

describe('引擎会话的工具端口', () => {
  it('引擎档案且在认领中：带端口，工具清单与平台端口一致，沙箱档与请求方取自任务与引擎表，声明收图', async () => {
    const { host, access, entry } = rig({ unattended: false });
    const port = engineToolsPort(host, task(), 'turn-1')!;
    expect(await port.descriptors()).toEqual(await access.list());
    expect(entry.requests).toEqual([
      {
        session: SESSION,
        options: {
          sandboxMode: 'workspace-write',
          requester: { name: codex.title, product: codex.brandIcon },
          unattended: false,
          imageInput: true,
        },
      },
    ]);
  });

  it('只读档与完全放行档各自换成平台的沙箱档', () => {
    const { host, entry } = rig({ unattended: false });
    engineToolsPort(host, task({ access: { level: 'read-only' } }), 'turn-1');
    engineToolsPort(host, task({ access: { level: 'full' } }), 'turn-1');
    expect(entry.requests.map((request) => request.options.sandboxMode)).toEqual([
      'read-only',
      'danger-full-access',
    ]);
  });

  it.each([
    ['成员任务', {}],
    ['召唤任务', { persona: { name: '示例人格', instructions: '正文' } }],
  ])('%s（不是引擎档案）：不带端口，也不向平台取', (_label, extra) => {
    const { host, control } = rig({ unattended: false });
    const member = task({
      profile: { id: 'member', name: '成员', provider: 'codex', command: 'codex', enabled: true },
      ...(extra as Partial<ExternalTask>),
    });
    expect(engineToolsPort(host, member, 'turn-1')).toBeUndefined();
    expect(control.tools).not.toHaveBeenCalled();
  });

  it('不在认领中（平台不给）：不带端口', () => {
    const { host } = rig({ owned: false, unattended: false });
    expect(engineToolsPort(host, task(), 'turn-1')).toBeUndefined();
  });

  it('这一句无人值守：如实告诉平台', () => {
    const { host, entry } = rig({ unattended: true });
    engineToolsPort(host, task(), 'turn-1');
    expect(entry.requests[0]!.options.unattended).toBe(true);
  });

  it('这一句没有经认领记过（例如重启后续跑）：按无人值守处理', () => {
    const { host, entry } = rig();
    engineToolsPort(host, task(), 'turn-1');
    expect(entry.requests[0]!.options.unattended).toBe(true);
  });
});

describe('工具调用', () => {
  it('成功：入参原样到平台，结果不是错误', async () => {
    const { host, access } = rig({ unattended: false });
    const port = engineToolsPort(host, task(), 'turn-1')!;
    const pending = port.invoke('page_open', { url: 'http://127.0.0.1:8080/' }, call('call-1'));
    await vi.waitFor(() => expect(access.calls).toHaveLength(1));
    expect(access.calls[0]).toMatchObject({
      name: 'page_open',
      input: { url: 'http://127.0.0.1:8080/' },
    });
    access.calls[0]!.settle('ok', '页面已打开');
    expect(await pending).toEqual({
      content: [{ type: 'text', text: '页面已打开' }],
      isError: false,
    });
  });

  it.each(['rejected', 'cancelled'] as const)(
    '%s：翻成错误结果，正文是平台给的那一句；只有取消另记一笔取消',
    async (status) => {
      const { host, access } = rig({ unattended: false });
      const port = engineToolsPort(host, task(), 'turn-1')!;
      const pending = port.invoke('page_open', {}, call('call-1'));
      await vi.waitFor(() => expect(access.calls).toHaveLength(1));
      access.calls[0]!.settle(status);
      expect(await pending).toEqual({
        content: [{ type: 'text', text: platformText(status) }],
        isError: true,
        ...(status === 'cancelled' ? { cancelled: true } : {}),
      });
    },
  );

  it('传给平台的调用标识就是这次调用在界面上那一行的标识', async () => {
    const { host, access } = rig({ unattended: false });
    const port = engineToolsPort(host, task(), 'turn-7')!;
    void port.invoke('page_open', {}, call('native-call'));
    await vi.waitFor(() => expect(access.calls).toHaveLength(1));
    // 同一轮、同一个原生调用标识经呈现层落成的工具行。
    const row = createProviderPresentation('codex', 'turn-7').project({
      kind: 'tool',
      phase: 'start',
      callId: 'native-call',
      name: 'page_open',
      toolKind: 'fetch',
      input: {},
      files: [],
    }).events[0] as { callId: string };
    expect(access.calls[0]!.callId).toBe(row.callId);
    access.calls[0]!.settle('ok');
  });

  it('执行方撤回这次调用：取消信号到平台，以取消结算', async () => {
    const { host, access } = rig({ unattended: false });
    const port = engineToolsPort(host, task(), 'turn-1')!;
    const withdraw = new AbortController();
    const pending = port.invoke('page_open', {}, { callId: 'call-1', signal: withdraw.signal });
    await vi.waitFor(() => expect(access.calls).toHaveLength(1));
    withdraw.abort();
    expect(await pending).toEqual({
      content: [{ type: 'text', text: platformText('cancelled') }],
      isError: true,
      cancelled: true,
    });
  });

  it('本插件收场：等待中的调用收到取消信号；工具不认取消也不挂住，之后的调用直接是错误结果', async () => {
    const { host, access } = rig({ unattended: false });
    access.ignoreCancel = true;
    const port = engineToolsPort(host, task(), 'turn-1')!;
    const pending = port.invoke('page_open', {}, call('call-1'));
    await vi.waitFor(() => expect(access.calls).toHaveLength(1));
    host.close();
    expect(access.calls[0]!.signal.aborted).toBe(true);
    expect((await pending).isError).toBe(true);
    const late = await port.invoke('page_open', {}, call('call-2'));
    expect(late.isError).toBe(true);
    expect(access.calls).toHaveLength(1);
    expect(engineToolsPort(host, task(), 'turn-2')).toBeUndefined();
  });

  it('平台装配失败：调用不拒绝，是带原因的错误结果', async () => {
    const { host, access } = rig({ unattended: false });
    access.call = () => Promise.reject(new Error('assembly-failed'));
    const port = engineToolsPort(host, task(), 'turn-1')!;
    const result = await port.invoke('page_open', {}, call('call-1'));
    expect(result).toEqual({ content: [{ type: 'text', text: 'assembly-failed' }], isError: true });
  });
});

describe('调用期间的相位', () => {
  it('平台可能正停着审批卡：调用期间算作有停着的提问，返回后相位回到运行中', async () => {
    const { host, access, phases } = rig({ unattended: false });
    const port = engineToolsPort(host, task(), 'turn-1')!;
    const pending = port.invoke('page_open', {}, call('call-1'));
    await vi.waitFor(() => expect(access.calls).toHaveLength(1));
    expect(host.asking(SESSION.sessionId)).toBe(true);
    expect(phases).toEqual([]);
    access.calls[0]!.settle('ok');
    await pending;
    expect(host.asking(SESSION.sessionId)).toBe(false);
    expect(phases).toEqual(['running']);
  });
});
