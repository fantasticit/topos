import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
import {
  ModelRuntimeProvider,
  TaskModelScope,
  useTaskModelChoice,
} from '@/features/models/application/task-model-choice.js';
import { submitTurn } from '@/features/conversation/data/session-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';

afterEach(cleanup);
const model: ListedModel = {
  id: 'p',
  channelId: 'c',
  channelDisplayName: '来源甲',
  displayName: '模型甲',
  remoteModelId: 'remote',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  available: true,
  references: [],
};
const settings = {
  revision: 1,
  grouping: 'provider',
  sourceOrder: ['c'],
  hiddenProfileIds: ['p'],
  groups: [
    {
      id: 'g',
      name: '组合甲',
      revision: 1,
      strategy: 'order',
      reselection: 'session',
      members: [{ profileId: 'p', enabled: true, weight: 1 }],
    },
  ],
};
function Task({ bridge, sessionId }: { bridge: HostBridge; sessionId: string }) {
  const scope = useTaskModelChoice('w', sessionId);
  return (
    <TaskModelScope value={scope}>
      <ComposerModel
        models={[model]}
        currentModelId="p"
        onSelect={() => undefined}
        onConfigure={() => undefined}
      />
      <button
        onClick={() =>
          void submitTurn(
            bridge,
            sessionId,
            '输入',
            'read-only',
            'p',
            'low',
            undefined,
            scope.selection,
            'stable-input',
          )
        }
      >
        提交{sessionId}
      </button>
    </TaskModelScope>
  );
}
function bridgeWith(call: HostBridge['call']): HostBridge {
  return {
    call,
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: Promise.resolve(),
  };
}
describe('任务模型选择入口', () => {
  it('隐藏档案不隐藏组候选，选组从真实提交入口传递且不污染另一任务', async () => {
    const call = vi.fn(async (method: string) =>
      method === 'model.presentation.get' ? settings : {},
    );
    const bridge = bridgeWith(call);
    render(
      <ModelRuntimeProvider bridge={bridge}>
        <Task bridge={bridge} sessionId="s" />
        <Task bridge={bridge} sessionId="other" />
      </ModelRuntimeProvider>,
    );
    const user = userEvent.setup();
    await user.click(document.querySelector('[data-composer-model]')!);
    const group = await waitFor(() => {
      const node = document.querySelector('[data-model-group-option="g"]');
      expect(node).not.toBeNull();
      return node!;
    });
    expect(document.querySelector('[data-model-option="p"]')).toBeNull();
    await user.click(group);
    await user.click(screen.getByRole('button', { name: '提交s' }));
    expect(call).toHaveBeenCalledWith('session.submit', {
      sessionId: 's',
      text: '输入',
      sandboxMode: 'read-only',
      inputId: 'stable-input',
      modelSelection: { kind: 'group', groupId: 'g' },
    });
    await user.click(screen.getByRole('button', { name: '提交other' }));
    expect(call).toHaveBeenCalledWith(
      'session.submit',
      expect.objectContaining({ sessionId: 'other', modelProfileId: 'p', thinkingValue: 'low' }),
    );
    expect(call.mock.calls.some(([method]) => method === 'model.select')).toBe(false);
  });
});

it('搜索框向上进入最后一个模型，选中和取消后焦点返回触发器', async () => {
  const select = vi.fn();
  render(
    <ComposerModel
      models={[model, { ...model, id: 'q', displayName: '模型乙' }]}
      currentModelId={null}
      onSelect={select}
      onConfigure={() => undefined}
    />,
  );
  const user = userEvent.setup();
  const trigger = document.querySelector<HTMLButtonElement>('[data-composer-model]')!;
  await user.click(trigger);
  await user.click(screen.getByRole('searchbox'));
  await user.keyboard('{ArrowUp}{Enter}');
  expect(select).toHaveBeenCalledWith('q');
  expect(document.activeElement).toBe(trigger);
  await user.click(trigger);
  await user.click(screen.getByRole('searchbox'));
  await user.keyboard('{Escape}');
  expect(document.activeElement).toBe(trigger);
});
