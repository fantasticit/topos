import { act, cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';
import type { UploadedFile } from '@/features/conversation/model/composer/attachments.js';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function Host(props: { onUpload: (file: File) => Promise<UploadedFile | undefined> }) {
  return (
    <div>
      <div data-outside="true">其他区域</div>
      <div data-conversation-column="true">
        <div data-transcript-body="true">对话正文</div>
        <ComposerToolbarProvider>
          <AppComposer
            draftKey="drop"
            workspaceId="w"
            sandboxMode="read-only"
            placement="transcript"
            dispatch={vi.fn()}
            onSend={vi.fn()}
            onStop={vi.fn()}
            modelReady
            onUpload={props.onUpload}
          />
        </ComposerToolbarProvider>
      </div>
    </div>
  );
}

function fileTransfer(entries: readonly { file: File; directory?: boolean }[]) {
  return {
    types: ['Files'],
    files: entries.map((entry) => entry.file),
    items: entries.map((entry) => ({
      kind: 'file',
      getAsFile: () => entry.file,
      webkitGetAsEntry: () => ({ isDirectory: entry.directory === true }),
    })),
    dropEffect: 'none',
  };
}

const uploaded = (name: string): UploadedFile => ({ path: `uploads/${name}` });

function overlayOf(container: HTMLElement) {
  return container.querySelector('[data-composer-drop]');
}

it('文件拖过输入卡片或对话区时整卡出现落点遮罩，进出子元素不闪烁，离开后消失', () => {
  const view = render(<Host onUpload={vi.fn()} />);
  const form = view.container.querySelector('form')!;
  const body = view.container.querySelector('[data-transcript-body]')!;
  const transfer = fileTransfer([{ file: new File(['a'], 'a.txt') }]);

  expect(overlayOf(view.container)).toBeNull();
  fireEvent.dragEnter(body, { dataTransfer: transfer });
  expect(overlayOf(view.container)).not.toBeNull();
  fireEvent.dragEnter(form, { dataTransfer: transfer });
  fireEvent.dragLeave(body, { dataTransfer: transfer });
  // 从对话区挪进输入卡片：先进后出，计数仍为正，遮罩不该闪一下。
  expect(overlayOf(view.container)).not.toBeNull();
  fireEvent.dragLeave(form, { dataTransfer: transfer });
  expect(overlayOf(view.container)).toBeNull();
});

it('拖的不是文件（选中的一段文字）时不出遮罩', () => {
  const view = render(<Host onUpload={vi.fn()} />);
  const form = view.container.querySelector('form')!;
  fireEvent.dragEnter(form, { dataTransfer: { types: ['text/plain'], files: [], items: [] } });
  expect(overlayOf(view.container)).toBeNull();
});

it('在对话区松手：文件按附件上传，遮罩收起', async () => {
  const upload = vi.fn(async (file: File) => uploaded(file.name));
  const view = render(<Host onUpload={upload} />);
  const body = view.container.querySelector('[data-transcript-body]')!;
  const transfer = fileTransfer([{ file: new File(['a'], 'a.txt') }]);
  fireEvent.dragEnter(body, { dataTransfer: transfer });
  await act(async () => {
    fireEvent.drop(body, { dataTransfer: transfer });
  });
  await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  expect(upload.mock.calls[0]![0].name).toBe('a.txt');
  expect(overlayOf(view.container)).toBeNull();
});

it('拖入文件夹：不静默丢弃，给出提示；同批的普通文件照常上传', async () => {
  const upload = vi.fn(async (file: File) => uploaded(file.name));
  const view = render(<Host onUpload={upload} />);
  const form = view.container.querySelector('form')!;
  const transfer = fileTransfer([
    { file: new File([], 'docs'), directory: true },
    { file: new File(['b'], 'b.txt') },
  ]);
  await act(async () => {
    fireEvent.drop(form, { dataTransfer: transfer });
  });
  await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  expect(upload.mock.calls[0]![0].name).toBe('b.txt');
  expect(view.container.querySelector('[data-attach-refused="folder"]')).not.toBeNull();
});

it('拖到其他区域松手：不上传，也不让窗口导航去打开这份文件', () => {
  const upload = vi.fn();
  const view = render(<Host onUpload={upload} />);
  const outside = view.container.querySelector('[data-outside]')!;
  const transfer = fileTransfer([{ file: new File(['a'], 'a.txt') }]);
  fireEvent.dragEnter(outside, { dataTransfer: transfer });
  expect(overlayOf(view.container)).toBeNull();
  const drop = createEvent.drop(outside, { dataTransfer: transfer });
  fireEvent(outside, drop);
  expect(drop.defaultPrevented).toBe(true);
  expect(upload).not.toHaveBeenCalled();
});
