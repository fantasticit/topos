/**
 * **接线**：粘贴一份文件，它要真的被上传、且真的插进一枚 `file` 芯片。
 *
 * 挑选规则本身在 `paste-files.test.ts`（纯函数，边角都在那儿）。这里只验那条线通不通
 * ——本仓反复出过「有实现、有用例、零调用者」的形态，而那种代码从行为上看就是不存在。
 *
 * 用真 `paste` 事件驱动：ProseMirror 的 `handlePaste` 只认真实事件，
 * 直接调组件内部函数测不出"事件到底有没有接上"。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { maxInlineUploadBytes } from '@topos/core/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { UploadedFile } from '@/features/conversation/model/composer/attachments.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface Uploaded {
  readonly name: string;
}

function renderComposer(options: { readonly withUpload: boolean }) {
  const uploaded: Uploaded[] = [];
  const upload = async (name: string): Promise<UploadedFile> => {
    uploaded.push({ name });
    return { path: `uploads/${name}` };
  };
  const view = render(
    <AppComposer
      workspaceId="ws"
      sandboxMode="workspace-write"
      placement="transcript"
      pendingSkill=""
      files={[]}
      workspaces={[]}
      dispatch={() => undefined}
      onSend={() => undefined}
      onStop={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
      {...(options.withUpload ? { onUpload: upload } : {})}
    />,
  );
  return { view, uploaded };
}

/** 造一次 `paste`：jsdom 没有 `DataTransfer`，把 `clipboardData` 直接挂上去。 */
function paste(target: Element, clipboard: { files?: File[]; text?: string }): void {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: clipboard.files ?? [],
      getData: () => clipboard.text ?? '',
      types: clipboard.text === undefined ? [] : ['text/plain'],
    },
  });
  target.dispatchEvent(event);
}

function editorOf(container: HTMLElement): Element {
  const editor = container.querySelector('[data-composer-input]');
  expect(editor).not.toBeNull();
  return editor as Element;
}

describe('粘贴文件', () => {
  it('粘一张图：上传它，并插一枚指向落点的芯片', async () => {
    const { view, uploaded } = renderComposer({ withUpload: true });

    paste(editorOf(view.container), {
      files: [new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' })],
    });

    await waitFor(() => {
      expect(uploaded.map((one) => one.name)).toEqual(['shot.png']);
    });
    await waitFor(() => {
      const chip = view.container.querySelector('[data-mention-kind="file"]');
      expect(chip?.getAttribute('data-mention-id')).toBe('uploads/shot.png');
    });
  });

  it('一次粘多份，每份都上传', async () => {
    const { view, uploaded } = renderComposer({ withUpload: true });

    paste(editorOf(view.container), {
      files: [
        new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }),
        new File([new Uint8Array([2])], 'b.pdf', { type: 'application/pdf' }),
      ],
    });

    await waitFor(() => {
      expect(uploaded.map((one) => one.name)).toEqual(['a.png', 'b.pdf']);
    });
  });

  it('粘纯文本不触发上传——最常用的那件事不能被拦掉', async () => {
    const { view, uploaded } = renderComposer({ withUpload: true });

    paste(editorOf(view.container), { text: '一段文字' });

    await settle();
    expect(uploaded).toEqual([]);
  });

  /** 剪贴板里同时有文本与快照（Word / 飞书 / 网页复制）：那是文本粘贴，不是上传。 */
  it('富文本粘贴不平白上传一张快照', async () => {
    const { view, uploaded } = renderComposer({ withUpload: true });

    paste(editorOf(view.container), {
      files: [new File([new Uint8Array([1])], 'snapshot.png', { type: 'image/png' })],
      text: '从别处复制的一段话',
    });

    await settle();
    expect(uploaded).toEqual([]);
  });

  /**
   * **粘贴与拖放是上限的第二条入口，一样得在读内容之前拦。**
   *
   * 只在回形针那个按钮上拦是拦不住的：拖一份 200 MB 的文件进输入框走的是这一条，
   * 而它同样把整份内容读成 base64 塞进单帧 JSON-RPC——界面卡死的形态一模一样。
   * 判据是**根本没读**（`readAsDataURL` 没被调用），不是"发了被拒"。
   */
  it('粘一份塞不进控制面的文件：不读、不传，并且把话说出来', async () => {
    const read = vi.spyOn(FileReader.prototype, 'readAsDataURL');
    const { view, uploaded } = renderComposer({ withUpload: true });
    const big = new File([new Uint8Array([1])], 'big.bin', { type: 'application/octet-stream' });
    // 真造几十 MB 太贵——判据本来就是 `size` 这一格。
    Object.defineProperty(big, 'size', { value: maxInlineUploadBytes() + 1 });

    paste(editorOf(view.container), { files: [big] });

    await waitFor(() => {
      expect(view.container.querySelector('[data-attach-refused]')).not.toBeNull();
    });
    expect(read).not.toHaveBeenCalled();
    expect(uploaded).toEqual([]);
  });

  it('没有上传能力时不拦粘贴——拦下却没处可传，用户会以为粘上了', async () => {
    const { view, uploaded } = renderComposer({ withUpload: false });

    paste(editorOf(view.container), {
      files: [new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' })],
    });

    await settle();
    expect(uploaded).toEqual([]);
    expect(view.container.querySelector('[data-mention-kind="file"]')).toBeNull();
  });
});

/** 让 effect 与微任务跑完。断言的是"这段时间里什么都没发生"。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
}

it('工具栏上传入口直接打开文件选择器', () => {
  const { view } = renderComposer({ withUpload: true });
  const click = vi.spyOn(HTMLInputElement.prototype, 'click');
  fireEvent.click(view.getByRole('button', { name: '上传附件' }));
  expect(click).toHaveBeenCalledTimes(1);
});
