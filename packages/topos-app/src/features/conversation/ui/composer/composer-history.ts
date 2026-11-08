import type { Editor } from '@tiptap/react';
import { useEffect, useMemo, useRef } from 'react';

import {
  IDLE_INPUT_HISTORY,
  stepInputHistory,
  type InputHistoryCursor,
} from '@/features/conversation/model/composer/input-history.js';
import { PLAIN_TEXT_BLOCK_SEPARATOR } from '@topos/ui/shared/ui/plain-text-clipboard.js';
import { composerDocument } from './editor-recipient.js';

export interface HistoryDraft {
  capture(body: string): string;
  restore(text: string): string;
}

/**
 * **输入框里的上下键翻历史**（规格：`openspec/changes/topos-composer-input-history`）。
 *
 * 交出去的两个函数身份恒定、读的都是 ref：编辑器的 `editorProps` 是钉住身份的（每换
 * 一次 TipTap 就整套 `setOptions` 一遍），不能因为历史多了一条就换。
 *
 * - `browsing`：正在翻历史时为真。那时上下键要排在候选菜单前面：翻出来的一句以
 *   `/路径` 结尾时，`/` 菜单随之弹出，让菜单先接的话历史就卡在那一句上；
 * - `onArrow`：在 `handleKeyDown` 里调，返回 `true` 表示这次按键被历史接走了；
 * - `noteUpdate`：在 `onUpdate` 里调。用户手动改了正文就退出浏览；历史自己写进去的
 *   那一次不算。
 */
export function useInputHistoryRecall(
  history: readonly string[] | undefined,
  editorRef: { readonly current: Editor | null },
  draft?: HistoryDraft,
) {
  const historyRef = useRef<readonly string[]>(history ?? []);
  const cursor = useRef<InputHistoryCursor>(IDLE_INPUT_HISTORY);
  const recalling = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    const next = history ?? [];
    historyRef.current = next;
    /*
     * **历史变了不清浏览状态，草稿更不能丢。** 浏览途中历史多出一条是常态：用户在模型
     * 输出时发的那句排着队，他接着写下一段、按 ↑ 回看，排队那句这时开跑。在一条会话里
     * 历史只往后追加，已有下标仍然有效；只在它超出新长度时收回到最后一条。换会话时整个
     * 输入框按会话重挂，发送后正文被清空（走 `noteUpdate`），都不靠这里清零。
     */
    const { index, draft } = cursor.current;
    if (index !== undefined && index >= next.length) {
      cursor.current =
        next.length === 0 ? { index: undefined, draft } : { index: next.length - 1, draft };
    }
  }, [history]);
  return useMemo(
    () => ({
      /** 正在翻历史。此时上下键先归历史——翻出来的那句可能自己弹出了候选菜单。 */
      browsing(): boolean {
        return cursor.current.index !== undefined;
      },
      onArrow(event: KeyboardEvent): boolean {
        const editor = editorRef.current;
        const direction = arrowOf(event);
        if (editor === null || direction === undefined || !caretAtEdge(editor, direction)) {
          return false;
        }
        const current = editor.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR });
        const adapter = draftRef.current;
        const step = stepInputHistory(
          historyRef.current,
          cursor.current,
          direction,
          adapter?.capture(current) ?? current,
        );
        if (step === undefined) {
          return false;
        }
        cursor.current = step.cursor;
        recalling.current = true;
        try {
          editor.commands.setContent(
            composerDocument(adapter?.restore(step.text) ?? step.text, true),
          );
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
export function caretAtEdge(editor: Editor, direction: 'up' | 'down'): boolean {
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
