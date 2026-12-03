import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { composerModelReady } from '@/features/conversation/ui/composer/composer-model-readiness.js';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { initialState } from '@/app/composition/app-state.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { serializeMention } from '@/shared/lib/mention.js';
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
  expect(view.container.querySelector('[data-model-required]')).toBeNull();
  const sendButton = view.container.querySelector('[data-composer-send="send"]')!;
  expect(sendButton.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(sendButton);
  expect(send).not.toHaveBeenCalled();
  expect(view.container.querySelector('[data-model-required]')).not.toBeNull();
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
  await userEvent.setup().click(view.container.querySelector('[data-composer-send="send"]')!);
  expect(send).not.toHaveBeenCalled();
  expect((view.container.querySelector('input[name="text"]') as HTMLInputElement).value).toBe(
    '待配置后发送',
  );
  const modelTrigger = view.container.querySelector('[data-composer-model]');
  expect(modelTrigger).not.toBeNull();
  const notice = view.container.querySelector<HTMLElement>('[data-model-required]');
  expect(notice?.getAttribute('role')).toBe('status');
  expect(notice?.hidden).toBe(false);
  expect(notice?.closest('form[data-composer]')).not.toBeNull();
  const configure = notice?.querySelector('button');
  expect(configure).not.toBeNull();
  dispatch.mockClear();
  await userEvent.setup().click(configure!);
  expect(dispatch).toHaveBeenCalledWith({ type: 'open-settings', pane: 'model' });
  expect((view.container.querySelector('input[name="text"]') as HTMLInputElement).value).toBe(
    '待配置后发送',
  );
  view.rerender(<ComposerDock {...props} models={[model]} currentModelId={model.id} />);
  expect(
    view.container.querySelector('[data-composer-send="send"]')?.getAttribute('aria-disabled'),
  ).toBeNull();
  fireEvent.submit(view.container.querySelector('form[data-composer]')!);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ text: '待配置后发送', modelProfileId: model.id }),
  );
  expect((view.container.querySelector('input[name="text"]') as HTMLInputElement).value).toBe('');
  send.mockClear();
  fireEvent.click(view.container.querySelector('[data-composer-send="send"]')!);
  expect(send).not.toHaveBeenCalled();
  expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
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

it('图片提交受阻后，从提示打开支持图片的模型列表并保留附件', async () => {
  const image = serializeMention({ kind: 'file', id: 'uploads/shot.png', label: 'shot.png' });
  const models: ListedModel[] = [
    model,
    { ...model, id: 'visual', inputModalities: ['text', 'image'] },
  ];
  const send = vi.fn();
  const view = render(
    <ComposerDock
      state={{
        ...initialState(),
        workspaceId: 'w1',
        currentSessionId: 's-image',
        pendingPrompt: `查看\n${image}`,
      }}
      placement="transcript"
      dispatch={vi.fn()}
      workspaces={[{ id: 'w1', name: '工作区' }]}
      files={[]}
      current={undefined}
      lastError=""
      submitError={{ message: '当前会话无法读取图片。', code: 'IMAGE_INPUT_UNAVAILABLE' }}
      onSend={send}
      onStop={vi.fn()}
      onAnswer={vi.fn()}
      onSelectWorkspace={vi.fn()}
      onCreateWorkspace={vi.fn()}
      onSelectModel={vi.fn()}
      thinking={{ value: undefined, onChange: vi.fn() }}
      models={models}
      currentModelId={model.id}
    />,
  );
  const action = view.container.querySelector('[data-submit-error] button:not([aria-label])')!;
  fireEvent.click(action);
  await waitFor(() =>
    expect(document.querySelector('[data-model-option="visual"]')).not.toBeNull(),
  );
  expect(document.querySelector('[data-model-option="local"]')).toBeNull();
  fireEvent.click(document.querySelector('[data-model-option="visual"]')!);
  fireEvent.click(view.container.querySelector('[data-composer-send="send"]')!);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ imageAttachmentPaths: ['uploads/shot.png'] }),
  );
  expect(view.container.querySelector('form[data-composer] [role="alert"]')).toBeNull();
});
