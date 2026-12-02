/**
 * P1-c：另开会话并带过输入（会话归属不转让时的真实入口）。新会话记下所选引擎、预填原草稿；
 * 没建成时不记、不预填，由输入框把草稿放回原会话。
 */
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { SESSION_ENGINE_NEEDS_NEW_SESSION_CODE } from '@topos/plugin-contract';
import { openNewTaskWithModel } from '@/app/composition/new-task-with-model.js';
import { sendLive } from '@/app/composition/app-flows.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  ModelRuntimeProvider,
  useTaskModelChoice,
} from '@/features/models/application/task-model-choice.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const selection = { kind: 'engine', owner: '示例插件甲', engineId: 'engine-a', ref: 'm' } as const;

function bridgeWith(fail = false): HostBridge {
  return {
    call: vi.fn(async (method: string) => {
      if (method === 'session.create') {
        if (fail) {
          throw new Error('create failed');
        }
        return { sessionId: 's-new', workspaceId: 'w', phase: 'idle' };
      }
      return {};
    }),
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: Promise.resolve(),
  };
}

function remembered(bridge: HostBridge, sessionId: string) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ModelRuntimeProvider bridge={bridge}>{children}</ModelRuntimeProvider>
  );
  return renderHook(() => useTaskModelChoice('w', sessionId), { wrapper }).result.current.selection;
}

it('新建会话、记下所选引擎、把草稿预填进新会话', async () => {
  const bridge = bridgeWith();
  const dispatch = vi.fn();
  const started = await openNewTaskWithModel(
    selection,
    '待带过的输入',
    bridge,
    'w',
    [{ id: 'w', name: '工作区' }],
    dispatch,
    vi.fn(),
  );
  expect(started).toBe(true);
  expect(bridge.call).toHaveBeenCalledWith('session.create', { workspaceId: 'w' });
  expect(dispatch).toHaveBeenCalledWith({ type: 'begin', sessionId: 's-new', workspaceId: 'w' });
  expect(dispatch).toHaveBeenLastCalledWith({ type: 'compose-prompt', text: '待带过的输入' });
  expect(remembered(bridge, 's-new')).toEqual(selection);
});

it('宿主回「须在新会话提交」：新建会话，同正文、附注、选择换新输入标识重发一次，原会话不报错', async () => {
  const submits: Record<string, unknown>[] = [];
  const bridge = bridgeWith();
  vi.mocked(bridge.call).mockImplementation(async (method: string, params?: unknown) => {
    if (method === 'session.create') {
      return { sessionId: 's-new', workspaceId: 'w', phase: 'idle' };
    }
    if (method === 'session.submit') {
      const body = params as Record<string, unknown>;
      submits.push(body);
      if (body.sessionId === 's1') {
        throw Object.assign(new Error('rejected'), {
          data: { code: SESSION_ENGINE_NEEDS_NEW_SESSION_CODE, pluginId: '示例插件甲' },
        });
      }
    }
    return {};
  });
  const dispatchLive = vi.fn();
  await sendLive(
    bridge,
    { ...initialState(), workspaceId: 'w', currentSessionId: 's1' },
    [{ id: 'w', name: '工作区' }],
    {
      workspaceId: 'w',
      sandboxMode: 'read-only',
      text: '一句话',
      annotations: { 示例插件甲: { k: 1 } },
      modelSelection: selection,
      inputId: 'first',
    },
    vi.fn(),
    dispatchLive,
  );
  expect(submits.map((one) => one.sessionId)).toEqual(['s1', 's-new']);
  const [first, second] = submits;
  expect(second).toMatchObject({
    text: '一句话',
    annotations: first?.annotations,
    modelSelection: selection,
  });
  expect(second?.inputId).not.toBe('first');
  expect(second).not.toHaveProperty('modelProfileId');
  expect(
    dispatchLive.mock.calls.some(([action]) => action.type === 'error' && action.message),
  ).toBe(false);
  expect(remembered(bridge, 's-new')).toEqual(selection);
});

it('只重发一次：新会话里再撞同一个码就照常报错', async () => {
  const bridge = bridgeWith();
  vi.mocked(bridge.call).mockImplementation(async (method: string) => {
    if (method === 'session.create') {
      return { sessionId: 's-new', workspaceId: 'w', phase: 'idle' };
    }
    if (method === 'session.submit') {
      throw Object.assign(new Error('rejected'), {
        data: { code: SESSION_ENGINE_NEEDS_NEW_SESSION_CODE },
      });
    }
    return {};
  });
  const dispatchLive = vi.fn();
  await sendLive(
    bridge,
    { ...initialState(), workspaceId: 'w', currentSessionId: 's1' },
    [{ id: 'w', name: '工作区' }],
    { workspaceId: 'w', sandboxMode: 'read-only', text: '一句话', modelSelection: selection },
    vi.fn(),
    dispatchLive,
  );
  const creates = vi.mocked(bridge.call).mock.calls.filter(([m]) => m === 'session.create');
  expect(creates).toHaveLength(1);
  expect(
    dispatchLive.mock.calls.some(
      ([action]) =>
        action.type === 'error' && action.code === SESSION_ENGINE_NEEDS_NEW_SESSION_CODE,
    ),
  ).toBe(true);
});

it('没建成：不记选择、不预填，回 false', async () => {
  const bridge = bridgeWith(true);
  const dispatch = vi.fn();
  const started = await openNewTaskWithModel(
    selection,
    '待带过的输入',
    bridge,
    'w',
    [{ id: 'w', name: '工作区' }],
    dispatch,
    vi.fn(),
  );
  expect(started).toBe(false);
  expect(dispatch.mock.calls.some(([action]) => action.type === 'compose-prompt')).toBe(false);
  expect(remembered(bridge, 's-new')).toBeUndefined();
});
