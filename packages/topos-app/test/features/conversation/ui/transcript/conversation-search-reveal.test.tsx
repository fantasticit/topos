import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { ConversationSearch } from '@/features/conversation/ui/transcript/ConversationSearch.js';

/*
 * 守的不变量：对话内搜索命中的那一行能被带回原消息。转录是虚拟化的，屏幕外的轮次
 * 不在 DOM 里；跳转必须经虚拟器把目标轮次挂出来并滚到它，而不是只在弹窗里列文本。
 */
afterEach(cleanup);

function rowsOf(count: number): TranscriptState['rows'] {
  return Array.from({ length: count }, (_, index) => [
    {
      id: `user-${String(index)}`,
      kind: 'text' as const,
      role: 'user' as const,
      text: `问题 ${String(index)}`,
      seq: index * 3 + 1,
      frozen: true,
    },
    {
      id: `tool-${String(index)}`,
      kind: 'tool' as const,
      name: 'test-tool',
      status: 'done',
      argsText: `参数 ${String(index)}`,
      seq: index * 3 + 2,
      frozen: true,
    },
    {
      id: `answer-${String(index)}`,
      kind: 'text' as const,
      role: 'assistant' as const,
      text: `回答 ${String(index)}`,
      seq: index * 3 + 3,
      frozen: true,
    },
  ]).flat();
}

function mountTranscript() {
  const rows = rowsOf(80);
  let top = 0;
  const attach = (node: HTMLDivElement | null) => {
    if (node === null) {
      return;
    }
    Object.defineProperties(node, {
      clientHeight: { configurable: true, get: () => 600 },
      scrollHeight: { configurable: true, get: () => 80 * 400 },
      scrollTop: {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = Math.max(0, Math.min(value, 80 * 400 - 600));
        },
      },
    });
    const canvas = node.querySelector<HTMLElement>('[data-transcript-virtual-canvas]');
    if (canvas !== null) {
      canvas.getBoundingClientRect = () => ({ top: -top }) as DOMRect;
    }
  };
  let reveal: ((rowId: string) => void) | null = null;
  const view = render(
    <TranscriptPane
      transcript={{ rows, lastSeq: rows.length, seen: new Set<string>() }}
      session={{ sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }}
      scrollPaneRef={attach}
      onNavigator={(next) => {
        reveal = next;
      }}
    />,
  );
  return { view, reveal: (id: string) => act(() => reveal?.(id)), top: () => top };
}

it('按行标识跳到它所在的轮次，屏幕外的轮次被挂出来', () => {
  const { view, reveal, top } = mountTranscript();
  // 助手一轮以它的首行（这里是工具行）为轮次标识；正文行要落回它所在的那一轮。
  const target = () => view.container.querySelector('[data-outline-target="tool-40"]');
  expect(target()).toBeNull();
  const before = top();
  reveal('answer-40');
  expect(top()).toBeLessThan(before);
  expect(target()).not.toBeNull();
  expect(view.container.querySelector('[data-outline-target="tool-79"]')).toBeNull();
});

it('搜索结果点一下就交出那一行的标识并关闭', () => {
  const onReveal = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <ConversationSearch rows={rowsOf(3)} onClose={onClose} onReveal={onReveal} />,
  );
  fireEvent.change(view.getByRole('textbox'), { target: { value: '回答 1' } });
  const result = document.querySelector<HTMLElement>('[data-search-result="answer-1"]');
  expect(result).not.toBeNull();
  fireEvent.click(result!);
  expect(onReveal).toHaveBeenCalledWith('answer-1');
  expect(onClose).toHaveBeenCalled();
});
