import { describe, expect, it, vi } from 'vitest';
import { createWorkspaceCommands } from '@/app/composition/workspace-commands.js';
import { initialState } from '@/app/composition/app-state.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { replayEvents } from '@topos/core';
import { createServerJournal } from '@topos/core/protocol';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';

const empty: UiSession = {
  sessionId: 'empty',
  workspaceId: 'main',
  phase: 'idle',
  pendingRequests: [],
  createdAt: 10,
};
function setup(sessions: readonly UiSession[] = [empty]) {
  const call = vi.fn(async (method: string) =>
    method === 'session.create' ? { ...empty, sessionId: 'created' } : { empty: true },
  );
  const bridge: HostBridge = {
    call,
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: new Promise(() => undefined),
  };
  const dispatch = vi.fn();
  const input = {
    bridge,
    state: { ...initialState(), workspaceId: 'main', sessions },
    current: undefined,
    workspaces: [{ id: 'main', name: 'main' }],
    dispatch,
    dispatchLive: vi.fn(),
    onSend: undefined,
    onRetrieve: undefined,
  };
  return { input, call, dispatch, commands: createWorkspaceCommands(input) };
}
describe('新建任务复用未发送会话', () => {
  it('本地尚未收到远程消息时仍按后台日志拒绝复用', async () => {
    const { commands, call } = setup();
    call.mockResolvedValueOnce({ empty: false });
    expect(await commands.handleNew()).toBe('created');
    expect(call).toHaveBeenCalledWith('session.is-empty', {
      workspaceId: 'main',
      sessionId: 'empty',
    });
  });
  it('原始会话仍无标题时也排除已有远程用户转录的会话', async () => {
    const { input, call } = setup();
    let live = reduceLive(emptyLive(), { type: 'put-session', session: empty });
    const journal = createServerJournal({ runId: 'remote' });
    const events = replayEvents([
      { seq: 1, value: { type: 'user.message', text: '远程消息' } },
    ] as never);
    for (const event of events) {
      live = reduceLive(live, {
        type: 'envelope',
        envelope: {
          type: 'frame',
          sessionId: 'empty',
          frame: journal.event(event),
        },
      });
    }
    expect(live.transcripts.empty?.rows.some((row) => row.role === 'user')).toBe(true);
    const commands = createWorkspaceCommands({ ...input, transcripts: live.transcripts });
    expect(await commands.handleNew()).toBe('created');
    expect(call).toHaveBeenCalledWith('session.create', { workspaceId: 'main' });
  });
  it('跳转同一工作区已有空会话，不调用创建接口', async () => {
    const { commands, call, dispatch } = setup();
    expect(await commands.handleNew()).toBe('empty');
    expect(call).not.toHaveBeenCalledWith('session.create', expect.anything());
    expect(dispatch).toHaveBeenCalledWith({
      type: 'begin',
      sessionId: 'empty',
      workspaceId: 'main',
    });
  });
  it('连续点击在重新渲染后仍共享在途创建', async () => {
    const { input, call, commands } = setup([]);
    const first = commands.handleNew();
    const second = createWorkspaceCommands(input).handleNew();
    expect(await Promise.all([first, second])).toEqual(['created', 'created']);
    expect(call.mock.calls.filter(([method]) => method === 'session.create')).toHaveLength(1);
  });
  it('按创建时间复用最近的空会话，工作区入口使用相同规则', async () => {
    const { commands, call } = setup([
      empty,
      { ...empty, sessionId: 'latest', createdAt: 20 },
      { ...empty, sessionId: 'other', workspaceId: 'other', createdAt: 30 },
    ]);
    expect(await commands.workspaceManagement.onNewInWorkspace?.('main')).toBe('latest');
    expect(call).toHaveBeenCalledWith('session.is-empty', {
      workspaceId: 'main',
      sessionId: 'latest',
    });
    expect(call).toHaveBeenCalledWith('workspace.select', { workspaceId: 'main' });
    expect(call).not.toHaveBeenCalledWith('session.create', expect.anything());
  });
  it.each([
    { title: 'sent' },
    { preview: 'queued' },
    { preview: '' },
    { phase: 'running' },
    { engine: { agent: 'external', project: 'project' } },
    { summon: { provider: 'expert-package', id: 'expert' } },
    { presentation: { title: 'assistant', pinned: true } },
    { presentation: { reusable: false } },
    { hasExternalTasks: true },
    { workspaceId: 'other' },
    { pendingRequests: [{ id: 'request', request: { type: 'input', prompt: '请选择' } }] },
  ] satisfies Partial<UiSession>[])('不复用已使用或不匹配的会话：%j', async (changes) => {
    const { commands, call } = setup([{ ...empty, ...changes } as UiSession]);
    expect(await commands.handleNew()).toBe('created');
    expect(call).toHaveBeenCalledWith('session.create', { workspaceId: 'main' });
  });
  it('创建失败后允许重试', async () => {
    const { commands, call, input } = setup([]);
    call.mockRejectedValueOnce(new Error('unavailable'));
    expect(await commands.handleNew()).toBeNull();
    expect(input.dispatchLive).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    expect(await commands.handleNew()).toBe('created');
  });
  it('查询失败不复用未知会话，改为独立创建', async () => {
    const { commands, call } = setup();
    call.mockRejectedValueOnce(new Error('unknown method'));
    expect(await commands.handleNew()).toBe('created');
  });
  it('查询尚未完成时连续点击也只有一次查询和创建', async () => {
    const { commands, call } = setup();
    let finish!: (value: { empty: boolean }) => void;
    call.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = commands.handleNew();
    const second = commands.handleNew();
    expect(call).toHaveBeenCalledTimes(1);
    finish({ empty: false });
    expect(await Promise.all([first, second])).toEqual(['created', 'created']);
    expect(call.mock.calls.filter(([method]) => method === 'session.create')).toHaveLength(1);
  });
});
