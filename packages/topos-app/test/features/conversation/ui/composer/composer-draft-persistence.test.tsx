import { act, cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';
import type { UploadedFile } from '@/features/conversation/model/composer/attachments.js';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function storedDraftEntries(): string[] {
  return Object.keys(localStorage).filter((name) => name.startsWith('topos.composer-draft'));
}

function Host(props: {
  initialKey: string;
  onSend?: () => void;
  onUpload?: (file: File) => Promise<UploadedFile | undefined>;
  expose?: (select: (key: string) => void) => void;
}) {
  const [key, setKey] = useState(props.initialKey);
  props.expose?.(setKey);
  return (
    <ComposerToolbarProvider>
      <AppComposer
        draftKey={key}
        workspaceId="w"
        sandboxMode="read-only"
        placement="transcript"
        dispatch={vi.fn()}
        onSend={props.onSend ?? vi.fn()}
        onStop={vi.fn()}
        modelReady
        {...(props.onUpload === undefined ? {} : { onUpload: props.onUpload })}
      />
    </ComposerToolbarProvider>
  );
}

async function editorOf(container: HTMLElement): Promise<HTMLElement> {
  return vi.waitFor(() => {
    const found = container.querySelector<HTMLElement>('[data-composer-input]');
    expect(found).not.toBeNull();
    return found!;
  });
}

it('草稿跨重启恢复：重新打开同一会话时输入框带回上次的正文，发送成功后不再恢复', async () => {
  const send = vi.fn();
  const first = render(<Host initialKey="persist-a" onSend={send} />);
  await userEvent.setup().type(await editorOf(first.container), '写到一半的任务');
  expect(storedDraftEntries()).toHaveLength(1);
  cleanup();

  // 模拟重启：内存表在新进程里是空的，这里换一个从未在本窗口用过、但存储里有的键。
  const persisted = localStorage.getItem(storedDraftEntries()[0]!)!;
  localStorage.setItem(storedDraftEntries()[0]!.replace('persist-a', 'persist-restart'), persisted);
  const second = render(<Host initialKey="persist-restart" onSend={send} />);
  const editor = await editorOf(second.container);
  await vi.waitFor(() => expect(editor.textContent).toBe('写到一半的任务'));

  fireEvent.submit(second.container.querySelector('form')!);
  expect(send).toHaveBeenCalledTimes(1);
  expect(storedDraftEntries().filter((name) => name.includes('persist-restart'))).toEqual([]);
});

it('存储里的草稿损坏时按空草稿处理，不抛错也不把坏数据填进输入框', async () => {
  localStorage.setItem('topos.composer-draft.v1:persist-broken', '{坏数据');
  localStorage.setItem('topos.composer-draft.v1:persist-shape', JSON.stringify({ text: 42 }));
  for (const key of ['persist-broken', 'persist-shape']) {
    const view = render(<Host initialKey={key} />);
    const editor = await editorOf(view.container);
    expect(editor.textContent).toBe('');
    cleanup();
  }
  expect(storedDraftEntries()).toEqual([]);
});

it('上传途中切到别的会话，附件落回发起上传的那条会话，不进当前会话', async () => {
  let finish!: (uploaded: UploadedFile) => void;
  const upload = vi.fn(
    () =>
      new Promise<UploadedFile | undefined>((resolve) => {
        finish = resolve;
      }),
  );
  let select!: (key: string) => void;
  const view = render(
    <Host
      initialKey="upload-origin"
      onUpload={upload}
      expose={(next) => {
        select = next;
      }}
    />,
  );
  const editor = await editorOf(view.container);
  const file = new File(['内容'], 'report.txt', { type: 'text/plain' });
  fireEvent.paste(editor, { clipboardData: { files: [file], getData: () => '' } });
  await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1));

  act(() => select('upload-elsewhere'));
  await act(async () => {
    finish({ path: 'uploads/report.txt' });
    await Promise.resolve();
  });

  act(() => select('upload-origin'));
  await vi.waitFor(() =>
    expect(
      view.container.querySelector('[data-attachment-card="uploads/report.txt"]'),
    ).not.toBeNull(),
  );
  // 结果已落定之后再看另一条会话：它没有被串进去。
  act(() => select('upload-elsewhere'));
  expect(view.container.querySelector('[data-attachment-card]')).toBeNull();
});
