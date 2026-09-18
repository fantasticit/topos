import type { Editor } from '@tiptap/react';
import { useEffect, useMemo, useRef } from 'react';

import {
  IDLE_INPUT_HISTORY,
  stepInputHistory,
  type InputHistoryCursor,
} from '@/features/conversation/model/composer/input-history.js';
import { PLAIN_TEXT_BLOCK_SEPARATOR } from '@topos/ui/shared/ui/plain-text-clipboard.js';
import { composerDocument } from './editor-recipient.js';

/**
 * **输入框里的上下键翻历史**（规格：`openspec/changes/topos-composer-input-history`）。
 *
 * 交出去的两个函数身份恒定、读的都是 ref：编辑器的 `editorProps` 是钉住身份的（每换
 * 一次 TipTap 就整套 `setOptions` 一遍），不能因为历史多了一条就换。
 *
 * - `onArrow`：在 `handleKeyDown` 里调，返回 `true` 表示这次按键被历史接走了；
 * - `noteUpdate`：在 `onUpdate` 里调。用户手动改了正文就退出浏览；历史自己写进去的
 *   那一次不算。
 */
export function useInputHistoryRecall(
  history: readonly string[] | undefined,
  editorRef: { readonly current: Editor | null },
) {
  const historyRef = useRef<readonly string[]>(history ?? []);
  const cursor = useRef<InputHistoryCursor>(IDLE_INPUT_HISTORY);
  const recalling = useRef(false);
  useEffect(() => {
    historyRef.current = history ?? [];
    // 历史变了（刚发出去一句、换了会话）：上一轮浏览的位置不再对得上，从头来。
    cursor.current = IDLE_INPUT_HISTORY;
  }, [history]);
  return useMemo(
    () => ({
      onArrow(event: KeyboardEvent): boolean {
        const editor = editorRef.current;
        const direction = arrowOf(event);
        if (editor === null || direction === undefined || !caretAtEdge(editor, direction)) {
          return false;
        }
        const current = editor.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR });
        const step = stepInputHistory(historyRef.current, cursor.current, direction, current);
        if (step === undefined) {
          return false;
        }
        cursor.current = step.cursor;
        recalling.current = true;
        try {
          editor.commands.setContent(composerDocument(step.text, true));
          editor.commands.focus('end');
        } finally {
          recalling.current = false;
        }
        event.preventDefault();
        return true;
      },
      noteUpdate(): void {
        if (!recalling.current) {
          cursor.current = IDLE_INPUT_HISTORY;
        }
      },
    }),
    [editorRef],
  );
}

/** 只认不带修饰键的上下键：带 Shift 是扩选，带 ⌘ / Ctrl / Alt 各有各的去处。 */
function arrowOf(event: KeyboardEvent): 'up' | 'down' | undefined {
  if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.isComposing) {
    return undefined;
  }
  if (event.key === 'ArrowUp') {
    return 'up';
  }
  return event.key === 'ArrowDown' ? 'down' : undefined;
}

/**
 * 光标在不在首行（按上）/ 末行（按下）。**不在就不接管**：多行正文里上下键本来是在
 * 行间移动光标，抢走它等于让用户改不了自己写的第二行。有选区时也不接管。
 */
function caretAtEdge(editor: Editor, direction: 'up' | 'down'): boolean {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  if (!empty) {
    return false;
  }
  // 只有硬换行与段落边界算换行；引用芯片也是叶子节点，按一个空格算，不然带芯片的
  // 那一行会被误判成「不在首行」。
  const leaf = (node: { type: { name: string } }) => (node.type.name === 'hardBreak' ? '\n' : ' ');
  const text =
    direction === 'up'
      ? state.doc.textBetween(0, from, '\n', leaf)
      : state.doc.textBetween(to, state.doc.content.size, '\n', leaf);
  return !text.includes('\n');
}
