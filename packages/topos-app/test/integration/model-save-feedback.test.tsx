/** 模型配置提交必须在当前对话框内给出明确结果，失败时不得丢弃用户草稿。 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ModelCenter } from '@/features/models/ui/ModelCenter.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';

afterEach(cleanup);

const CHANNEL: ListedModelChannel = {
  id: 'c1',
  displayName: '本地渠道',
  protocol: 'openai-compatible',
  baseUrl: 'http://127.0.0.1:11434/v1',
  auth: 'none',
  apiKeySet: false,
};

const MODEL: ListedModel = {
  id: 'p1',
  channelId: 'c1',
  channelDisplayName: '本地渠道',
  displayName: '本地模型',
  remoteModelId: 'qwen3',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  references: ['默认对话模型'],
};

async function openEditor() {
  const user = userEvent.setup();
  await user.click(document.querySelector('[data-model-more="p1"]')!);
  await user.click(await screen.findByRole('menuitem', { name: '修改' }));
  const name = document.querySelector('[data-model-display-name]')!;
  await user.clear(name);
  await user.type(name, 'qwen3-coder');
  return user;
}

describe('保存模型配置的成败反馈', () => {
  it('保存失败时保留编辑器与草稿，并在当前对话框显示失败', async () => {
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={() => Promise.reject(new Error('后台服务暂时不可用'))}
      />,
    );
    const user = await openEditor();

    await user.click(document.querySelector('[data-model-save]')!);

    await waitFor(() => expect(document.querySelector('[data-model-save-error]')).not.toBeNull());
    expect(document.querySelector('[data-model-editor]')).not.toBeNull();
    expect((document.querySelector('[data-model-display-name]') as HTMLInputElement).value).toBe(
      'qwen3-coder',
    );
  });

  it('保存成功后关闭编辑器', async () => {
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={async () => ({})}
      />,
    );
    const user = await openEditor();

    await user.click(document.querySelector('[data-model-save]')!);

    await waitFor(() => expect(document.querySelector('[data-model-editor]')).toBeNull());
  });

  it('保存进行中禁用重复提交', async () => {
    let resolveSave: (() => void) | undefined;
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    render(
      <ModelCenter
        models={[MODEL]}
        channels={[CHANNEL]}
        currentModelId="p1"
        onModelAction={save}
      />,
    );
    const user = await openEditor();
    const button = document.querySelector('[data-model-save]') as HTMLButtonElement;

    await user.click(button);
    await user.click(button);

    expect(save).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    resolveSave?.();
  });
});
