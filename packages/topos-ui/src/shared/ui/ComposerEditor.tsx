import Placeholder from '@tiptap/extension-placeholder';
import type { ComposerInputTicket } from '@topos/plugin-contract';
import { createInputLease } from '../lib/input-lease.js';
import { EditorContent, useEditor, type Editor, type EditorOptions } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';

import styles from './composer-editor.module.css';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  submitsComposerOnEnter,
  type ComposerSendShortcut,
} from '../../composer-shortcut.js';
import type { Mention } from '../lib/mention.js';
import { composerDocument } from '../lib/composer-document.js';
import { filesFromClipboard, filesFromDrop } from '../lib/paste-files.js';
import { createMentionExtension } from './mention-extension.js';
import { createPastedTextExtension } from './pasted-text-extension.js';
import { useInputHistoryRecall, type HistoryDraft } from './composer-history.js';
import { PLAIN_TEXT_BLOCK_SEPARATOR, plainTextClipboard } from './plain-text-clipboard.js';

export interface ComposerEditorHandle {
  captureInput(): ComposerInputTicket | null;
  applyInput(ticket: ComposerInputTicket, text: string): boolean;
  focus(position?: 'end' | 'selection'): void;
  noteDraftEdit(): void;
  /**
   * 插一枚芯片，**并且把光标前那根触发针（`/xxx` 或 `@`）一起吃掉**。
   *
   * 吃针这件事必须在这里做，不能交给调用方：调用方手里只有 `draft` 那串**序列化后**
   * 的文本，而针的长度要按文档位置算——正文里已经有芯片时，两套坐标对不上。
   */
  insertMention(mention: Mention): void;
  /**
   * 只把触发针吃掉，不插任何东西。
   *
   * 给**不产生芯片的那几档**用（召唤专家 / 专家团、换成员组）：它们做的是一次状态变更，
   * 屏幕上不留引用，但那根 `/xxx` 得消失。此前它们走的是 `clear()` ——整段草稿一起没
   * ——那在 `/` 只能出现在开头的年代恰好等价，而现在它会**删掉用户已经写好的正文**。
   */
  dropTrigger(): void;
  /**
   * 把整段正文换成这一句**裸文本**（召唤带进来的开场白）。
   *
   * **与 `insertMention` 是两条路**：那一条插的是一个 mention 节点，模型看见的是一个
   * 引用；这一条插的是用户接着会去改的一句话。把开场白走 mention 那条路的结果是
   * 输入框里出现一枚指向不存在扩展能力的芯片，而没有任何一处会报错。
   */
  /** references 为 true 时恢复序列化正文里的引用芯片，普通文本调用保持原义。 */
  setText(text: string, references?: boolean): void;
  serialized(): string;
  clear(): void;
}

export function ComposerEditor(props: {
  text: string;
  scopeKey?: string | undefined;
  /** 配置表单需接收模板等外部正文；聊天仍由编辑器管理当前草稿。 */
  controlled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  editable?: boolean;
  onChange: (text: string) => void;
  onCursorText?: (text: string) => void;
  onSubmit?: () => void;
  onKey?: (event: KeyboardEvent) => boolean;
  submitOnEnter?: boolean;
  sendShortcut?: ComposerSendShortcut;
  /**
   * 编辑器真的挂上了。
   *
   * **`immediatelyRender: false`**，因此第一次渲染时 `ref.current` 还是 `null`——
   * 外面那些"挂载之后往编辑器里插点什么"的动作全都会静静地落空。这个回调是它们
   * 唯一等得到的信号。
   */
  onReady?: () => void;
  /**
   * 粘贴 / 拖进来的文件交给谁。**不给即这条能力不存在**——与「不给 `onUpload` 就不摆
   * 回形针」同一条纪律：拦下一次粘贴却什么都不做，比不拦更糟（用户会以为粘上了）。
   */
  onFiles?: (files: readonly File[]) => void;
  /** 超过阈值的长粘贴折叠成文本块（`pasted-text-extension.tsx`）。不给即照常粘进正文。 */
  foldLongPaste?: boolean;
  /**
   * 这条会话里用户说过的话，按时间先后（`inputHistoryOf`）。给了就能用上下键翻，
   * 规则见 `composer-history.ts`。
   */
  history?: readonly string[] | undefined;
  historyDraft?: HistoryDraft;
  ref?: Ref<ComposerEditorHandle | null>;
}) {
  const placeholderRef = useRef(props.placeholder ?? '输入任务描述；@ 引用文件，/ 调用命令');
  placeholderRef.current = props.placeholder ?? '输入任务描述；@ 引用文件，/ 调用命令';
  const readyRef = useRef(props.onReady);
  readyRef.current = props.onReady;
  const options = useRef({
    onSubmit: props.onSubmit,
    onKey: props.onKey,
    onFiles: props.onFiles,
    foldLongPaste: props.foldLongPaste === true,
    submitOnEnter: props.submitOnEnter !== false,
    sendShortcut: props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT,
  });
  options.current = {
    onSubmit: props.onSubmit,
    onKey: props.onKey,
    onFiles: props.onFiles,
    foldLongPaste: props.foldLongPaste === true,
    submitOnEnter: props.submitOnEnter !== false,
    sendShortcut: props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT,
  };
  /*
   * **交给 `useEditor` 的配置身份要稳定。** 它每次提交都按引用比较 `content`、
   * `extensions` 的每一项与 `editorProps`，不相等就 `setOptions`——重建十几个扩展、
   * 让 ProseMirror 做一轮视图更新。输入框随根组件每帧重渲，这三样现造的话，边看
   * 输出边打字时每一帧都在和按键抢主线程。回调都经 `options` 这个 ref 转发，真正会
   * 变的只有读屏标签；`content` 只在创建时用得上（之后换正文走 `setText`）。
   */
  const [initialContent] = useState(() => composerDocument(props.text));
  const editorRef = useRef<Editor | null>(null);
  const emitted = useRef<string[]>([]);
  const recall = useInputHistoryRecall(props.history, editorRef, props.historyDraft);
  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        horizontalRule: false,
        link: false,
      }),
      Placeholder.configure({
        placeholder: () => placeholderRef.current,
      }),
      createMentionExtension(),
      createPastedTextExtension({ enabled: () => options.current.foldLongPaste }),
    ],
    [],
  );
  const ariaLabel = props.ariaLabel;
  const editorProps = useMemo<EditorOptions['editorProps']>(
    () => ({
      ...plainTextClipboard.editorProps,
      attributes: {
        class: styles.editor ?? '',
        'data-composer-input': 'true',
        role: 'textbox',
        'aria-multiline': 'true',
        ...(ariaLabel === undefined ? {} : { 'aria-label': ariaLabel }),
      },
      handleKeyDown(_view, event) {
        // 输入法确认候选词必须先交回编辑器；补全菜单同样不能抢走这次 Enter。
        if (event.isComposing || event.keyCode === 229) {
          return false;
        }
        /*
         * 上下键的先后：没在翻历史时菜单优先（菜单开着时方向键是在菜单里挑）；正在翻
         * 历史时历史优先——翻出来的那句可能自己弹出了候选菜单，让菜单接走就卡住了。
         */
        if (recall.browsing() && recall.onArrow(event)) {
          return true;
        }
        if (options.current.onKey?.(event) === true) {
          return true;
        }
        if (recall.onArrow(event)) {
          return true;
        }
        /*
         * **Enter 与 Cmd/Ctrl+Enter 二选一发送，另一种自动换行。**
         *
         * 两个修饰键都收，不嗅探平台：macOS 按 ⌘（`metaKey`）、其余按 Ctrl。
         * Shift+Enter 不参与切换，始终交回 ProseMirror 处理为换行。
         *
         * `submitOnEnter` 仍只回答"这一刻能不能发"（补全菜单开着时由外面关掉），
         * `sendShortcut` 才回答用哪个键发，两件事不能合成一个布尔值。
         */
        if (event.key !== 'Enter' || !options.current.submitOnEnter) {
          return false;
        }
        if (!submitsComposerOnEnter(options.current.sendShortcut, event)) {
          return false;
        }
        event.preventDefault();
        options.current.onSubmit?.();
        return true;
      },
      /*
       * **粘贴文件。** 截图、从文件管理器复制的文件，都走这里。
       *
       * 挑不出文件就 `return false` 交回 ProseMirror——那是普通的文本粘贴，
       * 拦下来会让"粘一段字"这件最常用的事失灵（挑选规则见 `paste-files.ts`：
       * 剪贴板里同时有文本时一律当文本处理）。
       */
      handlePaste(_view, event) {
        const picked = filesFromClipboard(event.clipboardData ?? {}, Date.now());
        return takeFiles(picked, event, options.current.onFiles);
      },
      /*
       * **拖文件进输入框。** 与粘贴共用同一条上传，只是挑选规则不看文本
       * （浏览器拖文件时会顺带给一个文件名文本，见 `filesFromDrop`）。
       */
      handleDrop(_view, event) {
        const picked = filesFromDrop(event.dataTransfer ?? {}, Date.now());
        return takeFiles(picked, event, options.current.onFiles);
      },
    }),
    [ariaLabel, recall],
  );
  const [inputLease] = useState(() => createInputLease(crypto.randomUUID()));
  const editor = useEditor({
    immediatelyRender: false,
    content: initialContent,
    /*
     * 粘进来怎么拆、复制出去怎么合，两端都取 `plainTextClipboard` 那一份——扩展能力源码面
     * 与提示词格用的是同一条规则，各写一份的下场是改一处、另外两处继续吞空行。
     */
    coreExtensionOptions: plainTextClipboard.coreExtensionOptions,
    extensions,
    editorProps,
    onUpdate: ({ editor: current }) => {
      inputLease.invalidate();
      recall.noteUpdate();
      const text = current.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR });
      if (props.controlled) {
        emitted.current.push(text);
      }
      props.onChange(text);
      props.onCursorText?.(
        current.state.doc.textBetween(0, current.state.selection.from, '\n', ' '),
      );
    },
    onSelectionUpdate: ({ editor: current }) => {
      props.onCursorText?.(
        current.state.doc.textBetween(0, current.state.selection.from, '\n', ' '),
      );
    },
  });
  useLayoutEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  /*
   * 显式给出类型参数。`props.ref` 是 `Ref<ComposerEditorHandle | null>`，而推断
   * 会把 `T` 收窄成 `ComposerEditorHandle`——于是编辑器还没挂载时那条合法的
   * `return null` 通不过编译（`tsc -p tsconfig.build.json` 当场失败，`vite build`
   * 走不到）。
   */
  useImperativeHandle<ComposerEditorHandle | null, ComposerEditorHandle | null>(
    props.ref,
    () => {
      if (editor === null) {
        return null;
      }
      return {
        captureInput() {
          if (!editor.isEditable || editor.view.composing) {
            return null;
          }
          return inputLease.capture(editor.state.selection.from, editor.state.selection.to);
        },
        applyInput(ticket, text) {
          if (
            !inputLease.consume(ticket, !editor.isEditable || editor.view.composing) ||
            text.length > 32000
          ) {
            return false;
          }
          editor.view.dispatch(editor.state.tr.insertText(text, ticket.from, ticket.to));
          return true;
        },
        focus(position = 'end') {
          editor.commands.focus(position === 'selection' ? undefined : 'end');
        },
        noteDraftEdit() {
          recall.noteUpdate();
        },
        insertMention(mention: Mention) {
          const eaten = triggerLength(editor);
          const at = editor.state.selection.from;
          editor
            .chain()
            .focus()
            .deleteRange({ from: at - eaten, to: at })
            .insertContent({ type: 'mention', attrs: mention })
            .run();
        },
        dropTrigger() {
          const eaten = triggerLength(editor);
          if (eaten === 0) {
            return;
          }
          const at = editor.state.selection.from;
          editor
            .chain()
            .focus()
            .deleteRange({ from: at - eaten, to: at })
            .run();
        },
        setText(text: string, references = false) {
          /*
           * **整段换掉，不是追加。** 这一句是新任务的开场白，而那一刻输入框里可能还
           * 留着上一次没发出去的半句——拼在一起的那段话两边都不认识。
           */
          editor.commands.setContent(composerDocument(text, references));
          editor.commands.focus('end');
        },
        serialized() {
          return editor.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR });
        },
        clear() {
          editor.commands.clearContent();
        },
      };
    },
    [editor, recall, inputLease],
  );

  // 挂上了就出声一次。**依赖里只有 `editor`**：把回调本身放进去会变成每渲染一次
  // 报一次，而外面那边正是靠它决定"要不要插一枚芯片"。
  useEffect(() => {
    if (editor !== null) {
      // 同源 native portal 会让 EditorContent 进入另一份文档，重算 ProseMirror 的选择区根。
      editor.view.updateRoot();
      readyRef.current?.();
    }
  }, [editor]);

  const previousScope = useRef(props.scopeKey);
  useLayoutEffect(() => {
    if (editor === null) {
      return;
    }
    const changedScope = previousScope.current !== props.scopeKey;
    previousScope.current = props.scopeKey;
    if (changedScope) {
      inputLease.invalidate();
      recall.noteUpdate();
      editor.commands.setContent(composerDocument(props.text, true), { emitUpdate: false });
    } else if (
      props.text === '' &&
      editor.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR }) !== ''
    ) {
      editor.commands.clearContent(false);
    }
  }, [editor, props.text, props.scopeKey, inputLease, recall]);

  useLayoutEffect(() => {
    if (!props.controlled || editor === null) {
      return;
    }
    const echoed = emitted.current.indexOf(props.text);
    if (echoed !== -1) {
      emitted.current.splice(0, echoed + 1);
      return;
    }
    if (editor.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR }) !== props.text) {
      emitted.current = [];
      inputLease.invalidate();
      editor.commands.setContent(composerDocument(props.text), { emitUpdate: false });
    }
  }, [editor, props.controlled, props.text, inputLease]);

  useEffect(() => {
    // 编辑权限变化不是正文编辑，不能触发 onChange 覆盖待恢复的接收对象。
    editor?.setEditable(props.editable !== false, false);
  }, [editor, props.editable]);

  // 召唤清单异步到达时占位语会从“文件”扩成“Agent 或文件”；触发一次空事务让
  // Placeholder 扩展重算装饰，不重建编辑器，也不丢用户已经输入的草稿。
  useEffect(() => {
    if (editor !== null) {
      editor.view.dispatch(editor.state.tr);
    }
  }, [editor, props.placeholder]);

  return (
    <>
      <input type="hidden" name="text" value={props.text} readOnly />
      <EditorContent editor={editor} className={styles.host ?? ''} />
    </>
  );
}

/**
 * 光标前那根**触发针**（`/xxx` 或 `@`）有多长；没有就是 0。
 *
 * ## 为什么按文档位置算，而不是对 `getText()` 做字符串裁剪
 *
 * `getText()` 把 mention 节点序列化成一整段结构化文本，而它在文档里
 * 只占**一个位置**（`atom` 的行内节点）。拿字符串的下标去删文档里的一段，正文里
 * 一有芯片两套坐标就错开。`textBetween` 那个 `'￼'` 就是为了把每个叶子节点算作
 * 一个字符，好让下面这个正则的匹配长度直接当位置差用。
 *
 * 只在**光标所在那个文本块内**回看（`$from.start()`），不跨段落：针不可能跨行，
 * 而跨过去只会让上一段结尾的一个 `/` 被误当成针。
 */
function triggerLength(editor: Editor): number {
  const { selection, doc } = editor.state;
  const before = doc.textBetween(selection.$from.start(), selection.from, '\n', '￼');
  return /(?:^|\s)([/@]\S*)$/u.exec(before)?.[1]?.length ?? 0;
}

/**
 * 收下这次粘贴 / 拖放里的文件。
 *
 * **返回值就是"拦不拦"**：拦了 ProseMirror 就不再走默认处理。挑不出文件、或者
 * 没人接（没给 `onFiles`）时一律不拦——拦下来却什么都不做，用户会以为粘上了。
 */
function takeFiles(
  files: readonly File[],
  event: { preventDefault: () => void },
  onFiles?: (files: readonly File[]) => void,
): boolean {
  if (files.length === 0 || onFiles === undefined) {
    return false;
  }
  event.preventDefault();
  onFiles(files);
  return true;
}
