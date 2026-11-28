import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { composerModelReady } from '@/features/conversation/ui/composer/composer-model-readiness.js';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { initialState } from '@/app/composition/app-state.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
afterEach(cleanup);
const model: ListedModel = {
  id: 'local',
  defaults: { purpose: 'chat' },
  references: [],
  channelId: 'local',
  channelDisplayName: '本机来源',
  remoteModelId: 'local',
  displayName: '本机模型',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  available: true,
};
it('无模型时保留草稿和配置入口，配置后正常发送', async () => {
  const send = vi.fn();
  const dispatch = vi.fn();
  const props = {
    state: { ...initialState(), workspaceId: 'w1', currentSessionId: 's1' },
    dispatch,
    placement: 'transcript' as const,
    workspaces: [{ id: 'w1', name: '工作区' }],
    files: [],
    current: undefined,
    lastError: '',
    onSend: send,
    onStop: vi.fn(),
    onAnswer: vi.fn(),
    onSelectWorkspace: vi.fn(),
    onCreateWorkspace: vi.fn(),
    onSelectModel: vi.fn(),
    thinking: { value: undefined, onChange: vi.fn() },
  };
  const view = render(<ComposerDock {...props} models={[]} currentModelId={null} />);
  const editor = view.container.querySelector<HTMLElement>('[data-composer-input]')!;
  await userEvent.setup().type(editor, '待配置后发送');
  view.rerender(
    <ComposerDock
      {...props}
      state={{ ...props.state, currentSessionId: 's2' }}
      models={[]}
      currentModelId={null}
    />,
  );
  expect((view.container.querySelector('input[name="text"]') as HTMLInputElement).value).toBe('');
  view.rerender(<ComposerDock {...props} models={[]} currentModelId={null} />);
  fireEvent.submit(view.container.querySelector('form[data-composer]')!);
  expect(send).not.toHaveBeenCalled();
  expect((view.container.querySelector('input[name="text"]') as HTMLInputElement).value).toBe(
    '待配置后发送',
  );
  const modelTrigger = view.container.querySelector('[data-composer-model]');
  expect(modelTrigger).not.toBeNull();
  fireEvent.click(modelTrigger!);
  expect(dispatch).toHaveBeenCalledWith({ type: 'open-settings', pane: 'model' });
  const configure = view.container.querySelector('[data-model-required] button');
  expect(configure).not.toBeNull();
  fireEvent.click(configure!);
  expect(dispatch).toHaveBeenCalledWith({ type: 'open-settings', pane: 'model' });
  view.rerender(<ComposerDock {...props} models={[model]} currentModelId={model.id} />);
  fireEvent.submit(view.container.querySelector('form[data-composer]')!);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ text: '待配置后发送', modelProfileId: model.id }),
  );
  expect((view.container.querySelector('input[name="text"]') as HTMLInputElement).value).toBe('');
});

it('任务模型覆盖默认模型，不使用不可用配置，模型组无需默认模型', () => {
  expect(composerModelReady([model], null, { kind: 'profile', profileId: model.id })).toBe(true);
  expect(composerModelReady([model], model.id, { kind: 'profile', profileId: 'missing' })).toBe(
    false,
  );
  expect(composerModelReady([{ ...model, available: false }], model.id, undefined)).toBe(false);
  expect(composerModelReady([model], null, { kind: 'group', groupId: 'selected' })).toBe(true);
  expect(composerModelReady([], null, { kind: 'group', groupId: 'selected' })).toBe(false);
});
