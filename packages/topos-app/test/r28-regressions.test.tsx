import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { useGuardedWorkspaceCommands } from '@/app/composition/use-guarded-navigation.js';
import { initialState } from '@/app/composition/app-state.js';
import { afterEach, expect, it, vi } from 'vitest';
import { runModelAction } from '@/app/composition/app-flows.js';
import { AuxiliaryRouteSettings } from '@/features/models/ui/AuxiliaryRouteSettings.js';
import { ModelSettingsProvider } from '@/features/models/application/model-settings-context.js';
import {
  emptyTranscript,
  applyFrame,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);
it.each(['ok', 'error', 'interrupted'] as const)(
  '收场 %s 定稿本轮正文和思考，但不冻结另一轮',
  (status) => {
    let state = emptyTranscript();
    let seq = 0;
    const send = (runId: string, event: Extract<ServerFrame, { kind: 'event' }>['event']) => {
      state = applyFrame(state, {
        v: 2,
        ts: 0,
        kind: 'event',
        seq: ++seq,
        runId,
        event,
      });
    };
    send('old', { type: 'message.delta', channel: 'answer', text: '结果' });
    send('old', { type: 'message.delta', channel: 'reasoning', text: '思考' });
    send('new', { type: 'message.delta', channel: 'answer', text: '下一轮' });
    send('old', {
      type: 'run.finished',
      status,
      usage: {
        wallMs: 3600,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        turns: 1,
      },
    });
    const old = state.rows.filter(
      (row) => row.runId === 'old' && ['text', 'think'].includes(row.kind),
    );
    expect(old.length).toBeGreaterThan(0);
    expect(old.every((row) => row.frozen)).toBe(true);
    expect(state.rows.find((row) => row.runId === 'new')?.frozen).toBe(false);
  },
);

it('真实动作层读取用途不自激 hydrate，开关可保存并保持启用', async () => {
  let gets = 0;
  const values = new Map<string, unknown>();
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'auxiliary.route.get') {
      gets += 1;
      if (gets > 8) {
        return new Promise(() => undefined);
      }
      return { revision: 0, value: { enabled: false, profileIds: [] } };
    }
    if (method === 'auxiliary.route.set') {
      values.set(String(params?.purpose), params?.value);
      return { revision: 1, value: params?.value };
    }
    if (method === 'model.list') {
      return { currentId: null, profiles: [], channels: [] };
    }
    return [];
  });
  const hydrate = vi.fn();
  function Harness() {
    const [, update] = useState(0);
    return (
      <ModelSettingsProvider
        value={{
          run: (m, p) =>
            runModelAction({ call } as never, m, p, (action) => {
              hydrate(action);
              update((v) => v + 1);
            }),
          models: [{ id: 'm', displayName: '可用模型', channelId: 'c' }] as never,
          channels: [],
          currentModelId: null,
        }}
      >
        <AuxiliaryRouteSettings visible />
      </ModelSettingsProvider>
    );
  }
  const view = render(<Harness />);
  const toggle = view.getAllByRole('switch')[0]!;
  await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false));
  expect(gets).toBe(2);
  expect(hydrate).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(values.get('title-generation')).toEqual({ enabled: true, profileIds: [] }),
  );
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
});

it('真实工作台动作端口在会话更新后不重启用途读取', async () => {
  const call = vi.fn(async () => ({ revision: 0, value: { enabled: false, profileIds: [] } }));
  const bridge = { call } as never;
  const model = { id: 'm', displayName: '可用模型', channelId: 'c' };
  const dispatchLive = vi.fn();
  function Harness() {
    const [version, update] = useState(0);
    const commands = useGuardedWorkspaceCommands({
      bridge,
      state: { ...initialState(), pendingPrompt: String(version) },
      current: undefined,
      workspaces: [],
      dispatch: () => undefined,
      dispatchLive,
      onSend: undefined,
    });
    return (
      <>
        <button data-parent-update={version} onClick={() => update((v) => v + 1)} />
        <ModelSettingsProvider
          value={{
            run: commands.handleModelAction,
            models: [model] as never,
            channels: [],
            currentModelId: null,
          }}
        >
          <AuxiliaryRouteSettings visible />
        </ModelSettingsProvider>
      </>
    );
  }
  const view = render(<Harness />);
  await waitFor(() => expect(view.getAllByRole('switch')[0]!.hasAttribute('disabled')).toBe(false));
  expect(call).toHaveBeenCalledTimes(2);
  fireEvent.click(view.container.querySelector('[data-parent-update]')!);
  await waitFor(() =>
    expect(view.container.querySelector('[data-parent-update="1"]')).not.toBeNull(),
  );
  expect(call).toHaveBeenCalledTimes(2);
});

it('用途读取失败后可就地重读并恢复编辑，重读本身不写配置', async () => {
  let unavailable = true;
  const run = vi.fn(async (method: string, input: Record<string, unknown>) => {
    if (method === 'auxiliary.route.get' && input.purpose === 'title-generation' && unavailable) {
      throw new Error('unavailable');
    }
    return { revision: 0, value: { enabled: false, profileIds: [] } };
  });
  const view = render(
    <ModelSettingsProvider
      value={{
        run,
        models: [{ id: 'm', channelId: 'c', displayName: '模型' }] as never,
        channels: [],
        currentModelId: null,
      }}
    >
      <AuxiliaryRouteSettings visible />
    </ModelSettingsProvider>,
  );
  const section = view.container.querySelector<HTMLElement>(
    '[data-settings-section="title-generation"]',
  )!;
  await within(section).findByRole('alert');
  expect(within(section).getByRole('switch').hasAttribute('disabled')).toBe(true);
  unavailable = false;
  fireEvent.click(within(section).getByRole('button', { name: '重新读取' }));
  await waitFor(() =>
    expect(within(section).getByRole('switch').hasAttribute('disabled')).toBe(false),
  );
  expect(within(section).queryByRole('alert')).toBeNull();
  expect(run.mock.calls.every(([method]) => method === 'auxiliary.route.get')).toBe(true);
});
