import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { initialState } from '@/app/composition/app-state.js';
import { ModelRuntimeProvider } from '@/features/models/application/task-model-choice.js';
import { submitTurn } from '@/features/conversation/data/session-commands.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);
const base: ListedModel = {
  id: 'plain',
  channelId: 'local',
  channelDisplayName: '本机来源',
  displayName: '普通模型',
  remoteModelId: 'plain',
  purpose: 'chat',
  defaults: { purpose: 'chat' },
  references: [],
  inputModalities: ['text'],
  outputModalities: ['text'],
  available: true,
};
const thinkingModel: ListedModel = {
  ...base,
  id: 'reason',
  displayName: '推理模型',
  thinking: {
    kind: 'levels',
    mapping: 'reasoning_effort',
    defaultValue: 'low',
    options: [
      { value: 'low', label: '低', enabled: true },
      { value: 'high', label: '高', enabled: true },
    ],
  },
};

for (const scoped of [false, true]) {
  it(`模型菜单更改档位后真实提交更新，无思考模型不携带档位（任务选择=${scoped}）`, async () => {
    const call = vi.fn<HostBridge['call']>(async (method) =>
      method === 'model.presentation.get'
        ? { revision: 1, grouping: 'provider', sourceOrder: [], hiddenProfileIds: [], groups: [] }
        : {},
    );
    const bridge = { call } as unknown as HostBridge;
    function Host() {
      const [modelId, setModel] = useState('reason');
      const [value, setValue] = useState<string>();
      return (
        <ComposerDock
          state={{ ...initialState(), workspaceId: 'r27i', currentSessionId: 's' }}
          dispatch={() => undefined}
          placement="transcript"
          workspaces={[{ id: 'r27i', name: '工作区' }]}
          files={[]}
          current={undefined}
          lastError=""
          models={[thinkingModel, base]}
          currentModelId={modelId}
          onSend={(payload) => {
            void submitTurn(
              bridge,
              's',
              payload.text,
              payload.sandboxMode,
              payload.modelProfileId,
              payload.thinkingValue,
              payload.annotations,
              payload.modelSelection,
            );
          }}
          onStop={() => undefined}
          onAnswer={() => undefined}
          onSelectWorkspace={() => undefined}
          onCreateWorkspace={() => undefined}
          onSelectModel={setModel}
          thinking={{ value, onChange: setValue }}
        />
      );
    }
    const view = render(
      scoped ? (
        <ModelRuntimeProvider bridge={bridge}>
          <Host />
        </ModelRuntimeProvider>
      ) : (
        <Host />
      ),
    );
    const user = userEvent.setup();
    await user.click(document.querySelector('[data-composer-model]')!);
    await user.click(
      await waitFor(() => {
        const row = document.querySelector('[data-model-option="reason"]');
        expect(row).not.toBeNull();
        return row!;
      }),
    );
    // 思考档位常驻在工具条上（U12）：模型菜单里不再有它。
    const pick = await waitFor(() => {
      const button = document.querySelector<HTMLElement>('[data-thinking-pick]');
      expect(button).not.toBeNull();
      return button!;
    });
    await user.click(pick);
    await user.click(
      await waitFor(() => {
        const option = document.querySelector<HTMLElement>('[data-thinking-option="high"]');
        expect(option).not.toBeNull();
        return option!;
      }),
    );
    await waitFor(() =>
      expect(
        document.querySelector('[data-thinking-pick]')?.getAttribute('data-thinking-value'),
      ).toBe('high'),
    );
    const send = async () => {
      const editor = view.container.querySelector<HTMLElement>('[data-composer-input]')!;
      await user.type(editor, '验证参数');
      fireEvent.submit(view.container.querySelector('form[data-composer]')!);
      await waitFor(() =>
        expect(call.mock.calls.some(([method]) => method === 'session.submit')).toBe(true),
      );
    };
    await send();
    const first = call.mock.calls
      .filter(([method]) => method === 'session.submit')
      .at(-1)?.[1] as Record<string, unknown>;
    expect(
      scoped
        ? (first['modelSelection'] as Record<string, unknown>)['thinkingValue']
        : first['thinkingValue'],
    ).toBe('high');
    call.mockClear();
    await user.click(document.querySelector('[data-composer-model]')!);
    await user.click(await waitFor(() => document.querySelector('[data-model-option="plain"]')!));
    // 不支持思考的模型不摆这个控件。
    await waitFor(() => expect(document.querySelector('[data-thinking-pick]')).toBeNull());
    await send();
    const params = call.mock.calls
      .filter(([method]) => method === 'session.submit')
      .at(-1)?.[1] as Record<string, unknown>;
    expect(params).not.toHaveProperty('thinkingValue');
    expect(params['modelSelection'] ?? {}).not.toHaveProperty('thinkingValue');
  });
}
