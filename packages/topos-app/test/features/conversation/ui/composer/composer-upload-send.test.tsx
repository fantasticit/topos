import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';
import type { UploadedFile } from '@/features/conversation/model/composer/attachments.js';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

let sequence = 0;

/** 一次可控的上传：测试决定它何时成、何时败。 */
function deferredUpload() {
  const settles: { resolve: (file: UploadedFile) => void; reject: (error: Error) => void }[] = [];
  const upload = vi.fn(
    (_file: File) =>
      new Promise<UploadedFile | undefined>((resolve, reject) => {
        settles.push({ resolve, reject });
      }),
  );
  return { upload, settles };
}

function renderComposer(upload: (file: File) => Promise<UploadedFile | undefined>) {
  const onSend = vi.fn();
  const view = render(
    <ComposerToolbarProvider>
      <AppComposer
        draftKey={`upload-send-${++sequence}`}
        workspaceId="w"
        sandboxMode="read-only"
        placement="transcript"
        dispatch={vi.fn()}
        onSend={onSend}
        onStop={vi.fn()}
        modelReady
        onUpload={upload}
      />
    </ComposerToolbarProvider>,
  );
  return { view, onSend };
}

async function dropFile(form: HTMLFormElement, name: string) {
  const file = new File(['a'], name);
  await act(async () => {
    fireEvent.drop(form, {
      dataTransfer: {
        types: ['Files'],
        files: [file],
        items: [{ kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => ({}) }],
      },
    });
  });
}

function formOf(view: ReturnType<typeof render>) {
  return view.container.querySelector<HTMLFormElement>('form[data-composer]')!;
}

function waitingOf(view: ReturnType<typeof render>) {
  return view.container.querySelector('[data-composer-send-waiting]');
}

function editableOf(view: ReturnType<typeof render>) {
  return view.container.querySelector('[data-composer-input]')?.getAttribute('contenteditable');
}

it('上传中点发送：不被拦，进入等待、草稿只读；附件就绪即投递并带上附件', async () => {
  const { upload, settles } = deferredUpload();
  const { view, onSend } = renderComposer(upload);
  await dropFile(formOf(view), 'report.pdf');
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  fireEvent.submit(formOf(view));
  await waitFor(() => expect(waitingOf(view)).not.toBeNull());
  expect(editableOf(view)).toBe('false');
  expect(onSend).not.toHaveBeenCalled();
  await act(async () => {
    settles[0]!.resolve({ path: 'uploads/report.pdf' });
  });
  await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
  expect(JSON.stringify(onSend.mock.calls[0]![0])).toContain('uploads/report.pdf');
  expect(waitingOf(view)).toBeNull();
});

it('等待中按「取消」：撤回发送、恢复可编辑，上传照常完成但不发送', async () => {
  const { upload, settles } = deferredUpload();
  const { view, onSend } = renderComposer(upload);
  await dropFile(formOf(view), 'report.pdf');
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  fireEvent.submit(formOf(view));
  const waiting = await waitFor(() => {
    const found = waitingOf(view);
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.click(waiting.querySelector('button')!);
  await waitFor(() => expect(waitingOf(view)).toBeNull());
  expect(editableOf(view)).toBe('true');
  await act(async () => {
    settles[0]!.resolve({ path: 'uploads/report.pdf' });
  });
  await waitFor(() =>
    expect(
      view.container.querySelector('[data-attachment-card="uploads/report.pdf"]'),
    ).not.toBeNull(),
  );
  expect(onSend).not.toHaveBeenCalled();
});

it('上传失败的附件留在附件区，重试成功后成为附件；移除则消失', async () => {
  const { upload, settles } = deferredUpload();
  const { view } = renderComposer(upload);
  await dropFile(formOf(view), 'data.xlsx');
  await dropFile(formOf(view), 'other.txt');
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
  const settleOf = (name: string) =>
    settles[upload.mock.calls.map(([file]) => file.name).lastIndexOf(name)]!;
  await act(async () => {
    settleOf('data.xlsx').reject(new Error('文件已被移动'));
  });
  const failed = await waitFor(() => {
    const found = view.container.querySelector('[data-upload-failed="data.xlsx"]');
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.click(failed.querySelectorAll('button')[0]!);
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(3));
  expect(view.container.querySelector('[data-upload-failed="data.xlsx"]')).toBeNull();
  await act(async () => {
    settleOf('data.xlsx').resolve({ path: 'uploads/data.xlsx' });
  });
  await waitFor(() =>
    expect(
      view.container.querySelector('[data-attachment-card="uploads/data.xlsx"]'),
    ).not.toBeNull(),
  );
  // 另一份：失败后直接移除。
  await act(async () => {
    settleOf('other.txt').reject(new Error('读不出'));
  });
  const otherFailed = await waitFor(() => {
    const found = view.container.querySelector('[data-upload-failed="other.txt"]');
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.click(otherFailed.querySelectorAll('button')[1]!);
  await waitFor(() =>
    expect(view.container.querySelector('[data-upload-failed="other.txt"]')).toBeNull(),
  );
});

it('等待中附件失败：消息不发，说明原因；移除失败附件后说明收起', async () => {
  const { upload, settles } = deferredUpload();
  const { view, onSend } = renderComposer(upload);
  await dropFile(formOf(view), 'data.xlsx');
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  fireEvent.submit(formOf(view));
  await waitFor(() => expect(waitingOf(view)).not.toBeNull());
  await act(async () => {
    settles[0]!.reject(new Error('文件已被移动'));
  });
  await waitFor(() => expect(view.container.querySelector('[data-upload-blocked]')).not.toBeNull());
  expect(onSend).not.toHaveBeenCalled();
  expect(editableOf(view)).toBe('true');
  const failed = view.container.querySelector('[data-upload-failed="data.xlsx"]')!;
  fireEvent.click(failed.querySelectorAll('button')[1]!);
  await waitFor(() => expect(view.container.querySelector('[data-upload-blocked]')).toBeNull());
  expect(onSend).not.toHaveBeenCalled();
});
