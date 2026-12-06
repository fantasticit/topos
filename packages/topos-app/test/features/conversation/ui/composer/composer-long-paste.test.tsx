import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const LOG = Array.from({ length: 60 }, (_, index) => `第 ${String(index + 1)} 行日志`).join('\n');

// 草稿按键常驻内存表：每条用例换一个键，免得上一条的正文串进来。
let sequence = 0;

function mount(onSend = vi.fn()) {
  sequence += 1;
  const view = render(
    <ComposerToolbarProvider>
      <AppComposer
        draftKey={`long-paste-${String(sequence)}`}
        workspaceId="w"
        sandboxMode="read-only"
        placement="transcript"
        dispatch={vi.fn()}
        onSend={onSend}
        onStop={vi.fn()}
        modelReady
      />
    </ComposerToolbarProvider>,
  );
  return { view, onSend };
}

async function editorOf(container: HTMLElement): Promise<HTMLElement> {
  return vi.waitFor(() => {
    const found = container.querySelector<HTMLElement>('[data-composer-input]');
    expect(found).not.toBeNull();
    return found!;
  });
}

function paste(editor: HTMLElement, text: string) {
  fireEvent.paste(editor, {
    clipboardData: {
      files: [],
      types: ['text/plain'],
      getData: (format: string) => (format === 'text/plain' ? text : ''),
    },
  });
}

function blockOf(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[data-pasted-text]');
}

async function foldedBlock(container: HTMLElement): Promise<HTMLElement> {
  return vi.waitFor(() => {
    const block = blockOf(container);
    expect(block).not.toBeNull();
    return block!;
  });
}

function sentText(onSend: ReturnType<typeof vi.fn>): string {
  return (onSend.mock.calls[0]![0] as { text: string }).text;
}

it('超过阈值的粘贴折叠成文本块；发送时内联原文', async () => {
  const { view, onSend } = mount();
  const editor = await editorOf(view.container);
  paste(editor, LOG);
  await vi.waitFor(() => expect(blockOf(view.container)).not.toBeNull());
  expect(blockOf(view.container)!.getAttribute('data-pasted-lines')).toBe('60');
  expect(editor.textContent).not.toContain('第 30 行日志');

  fireEvent.submit(view.container.querySelector('form')!);
  expect(onSend).toHaveBeenCalledTimes(1);
  expect(sentText(onSend)).toContain(LOG);
});

it('阈值以内的粘贴照常进正文，不折叠', async () => {
  const { view } = mount();
  const editor = await editorOf(view.container);
  paste(editor, '一行\n两行\n三行');
  await vi.waitFor(() => expect(editor.textContent).toContain('三行'));
  expect(blockOf(view.container)).toBeNull();
});

it('点开文本块编辑后保存：发送的是改过的原文；取消则不改', async () => {
  const { view, onSend } = mount();
  const editor = await editorOf(view.container);
  paste(editor, LOG);
  const block = await foldedBlock(view.container);

  fireEvent.click(within(block).getByRole('button', { name: '查看与编辑粘贴的文本' }));
  let dialog = await screen.findByRole('dialog');
  const area = within(dialog).getByRole('textbox');
  expect((area as HTMLTextAreaElement).value).toBe(LOG);
  fireEvent.change(area, { target: { value: `${LOG}\n补一行` } });
  // 用例里没有应用根上的按钮配置，antd 会在两个汉字间插空格。
  fireEvent.click(within(dialog).getByRole('button', { name: /^取\s?消$/u }));
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  fireEvent.click(
    within(blockOf(view.container)!).getByRole('button', { name: '查看与编辑粘贴的文本' }),
  );
  dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '改过的日志' } });
  fireEvent.click(within(dialog).getByRole('button', { name: /^保\s?存$/u }));
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  fireEvent.submit(view.container.querySelector('form')!);
  expect(sentText(onSend)).toContain('改过的日志');
  expect(sentText(onSend)).not.toContain('第 30 行日志');
});

it('展开到输入框：文本块还原为正文', async () => {
  const { view } = mount();
  const editor = await editorOf(view.container);
  paste(editor, LOG);
  const block = await foldedBlock(view.container);
  fireEvent.click(within(block).getByRole('button', { name: '查看与编辑粘贴的文本' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '展开到输入框' }));
  await vi.waitFor(() => expect(blockOf(view.container)).toBeNull());
  expect(editor.textContent).toContain('第 30 行日志');
});

it('× 移除文本块', async () => {
  const { view, onSend } = mount();
  const editor = await editorOf(view.container);
  paste(editor, LOG);
  const block = await foldedBlock(view.container);
  fireEvent.click(within(block).getByRole('button', { name: '移除' }));
  await vi.waitFor(() => expect(blockOf(view.container)).toBeNull());
  expect([
    editor.textContent,
    view.container.querySelector<HTMLInputElement>('input[name=text]')!.value.length,
  ]).toEqual(['', 0]);
  fireEvent.submit(view.container.querySelector('form')!);
  expect(onSend.mock.calls).toEqual([]);
});

it('光标在文本块后按退格：第一次只选中，第二次才删除', async () => {
  const { view } = mount();
  const editor = await editorOf(view.container);
  paste(editor, LOG);
  await vi.waitFor(() => expect(blockOf(view.container)).not.toBeNull());
  act(() => {
    fireEvent.keyDown(editor, { key: 'Backspace' });
  });
  expect(blockOf(view.container)).not.toBeNull();
  expect(blockOf(view.container)!.closest('.ProseMirror-selectednode')).not.toBeNull();
  act(() => {
    fireEvent.keyDown(editor, { key: 'Backspace' });
  });
  await vi.waitFor(() => expect(blockOf(view.container)).toBeNull());
});
