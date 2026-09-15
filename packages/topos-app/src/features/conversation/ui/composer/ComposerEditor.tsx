import Placeholder from '@tiptap/extension-placeholder';
import { Fragment, Slice } from '@tiptap/pm/model';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';

import styles from '@/features/conversation/ui/composer/composer-editor.module.css';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  submitsComposerOnEnter,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';
import type { Mention } from '@/shared/lib/mention.js';
import { replaceEditorRecipient, composerDocument } from './editor-recipient.js';
import { recipientOf } from '@/shared/lib/recipient.js';
import { filesFromClipboard, filesFromDrop } from '@/shared/lib/paste-files.js';
import { createMentionExtension } from '@/shared/ui/mention-extension.js';

/**
 * 段与段之间用**一个**换行接起来。
 *
 * tiptap 的 `getText` 缺省拿 `\n\n` 接段落，而这里的文档构造（`composerDocument`）是
 * 按单个 `\n` 把正文拆成段落的——两边不互逆，一段多行文本**每进出一次就多长一倍空行**。
 * 粘贴走的正是这条路：ProseMirror 把纯文本按换行拆成多个段落，于是用户复制自己那条
 * 三行的消息、粘回来再发，模型收到的是行行之间空一行的另一段话，而屏幕上看不出区别
 * （气泡与输入框都是 `white-space: pre-wrap`）。
 *
 * 用户自己按 Shift+Enter 敲的换行是 `hardBreak`，它的 `renderText` 本来就吐一个 `\n`，
 * 不受这一项影响。
 */
const BLOCK_SEPARATOR = '\n';

export interface ComposerEditorHandle {
  setRecipient(mention?: Mention): void;
  focus(): void;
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
   * 给**不产生芯片的那几档**用（召唤专家 / 专家团、换团队）：它们做的是一次状态变更，
   * 屏幕上不留引用，但那根 `/xxx` 得消失。此前它们走的是 `clear()` ——整段草稿一起没
   * ——那在 `/` 只能出现在开头的年代恰好等价，而现在它会**删掉用户已经写好的正文**。
   */
  dropTrigger(): void;
  /**
   * 把整段正文换成这一句**裸文本**（召唤带进来的开场白）。
   *
   * **与 `insertMention` 是两条路**：那一条插的是一个 mention 节点，模型看见的是一个
   * 引用；这一条插的是用户接着会去改的一句话。把开场白走 mention 那条路的结果是
   * 输入框里出现一枚指向不存在技能的芯片，而没有任何一处会报错。
   */
  /** references 为 true 时恢复序列化正文里的引用芯片，普通文本调用保持原义。 */
  setText(text: string, references?: boolean): void;
  serialized(): string;
  clear(): void;
}

export function ComposerEditor(props: {
  text: string;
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
  ref?: Ref<ComposerEditorHandle | null>;
}) {
  const placeholderRef = useRef(props.placeholder ?? '输入任务描述；@ 引用文件，/ 调用技能与专家');
  placeholderRef.current = props.placeholder ?? '输入任务描述；@ 引用文件，/ 调用技能与专家';
  const readyRef = useRef(props.onReady);
  readyRef.current = props.onReady;
  const options = useRef({
    onSubmit: props.onSubmit,
    onKey: props.onKey,
    onFiles: props.onFiles,
    submitOnEnter: props.submitOnEnter !== false,
    sendShortcut: props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT,
  });
  options.current = {
    onSubmit: props.onSubmit,
    onKey: props.onKey,
    onFiles: props.onFiles,
    submitOnEnter: props.submitOnEnter !== false,
    sendShortcut: props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT,
  };
  const editor = useEditor({
    immediatelyRender: false,
    content: composerDocument(props.text),
    /*
     * **从输入框复制出去的那一份也按单个换行接段。**
     *
     * 这是同一条接缝的第四端：tiptap 无条件挂着 `ClipboardTextSerializer`，它缺省用
     * `\n\n`。不配的话，用户在输入框里选中一段带空行的正文按 Cmd+C，出去的每个空行
     * 都会膨胀（段落分隔 `\n\n` 叠上空段落自己那一份），粘回来再复制一次继续翻倍。
     * 同一个应用里普通粘贴走的是 HTML 那一路，所以这条从界面上完全看不出来。
     */
    coreExtensionOptions: {
      clipboardTextSerializer: { blockSeparator: BLOCK_SEPARATOR },
    },
    extensions: [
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
    ],
    editorProps: {
      attributes: {
        class: styles.editor ?? '',
        'data-composer-input': 'true',
        role: 'textbox',
        'aria-multiline': 'true',
        ...(props.ariaLabel === undefined ? {} : { 'aria-label': props.ariaLabel }),
      },
      handleKeyDown(_view, event) {
        // 输入法确认候选词必须先交回编辑器；补全菜单同样不能抢走这次 Enter。
        if (event.isComposing || event.keyCode === 229) {
          return false;
        }
        if (options.current.onKey?.(event) === true) {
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
       * **粘进来的纯文本按单个换行拆段。**
       *
       * ProseMirror 自己那份解析器用的是 `text.split(/(?:\r\n?|\n)+/)`——**`+` 量词把
       * 连续换行折成一次分割**，于是"段落之间空一行"这种最常见的 prompt 写法，一粘进来
       * 空行就没了。接着它与 `BLOCK_SEPARATOR` 一合，出去的是结构被抹平的另一段话，
       * 而两侧都是 `white-space: pre-wrap`，屏幕上看不出区别。
       *
       * 这一份保留空行（空段落），与 `composerDocument` 的拆法、与取文本时的合法逐字互逆。
       * **接缝有四端**：粘贴解析（这里）、文档构造、取文本、复制出去时的序列化
       *（`coreExtensionOptions.clipboardTextSerializer`，见上）。只对齐其中一端时，
       * 损耗不会消失，只会换个方向——这条是实测出来的，不是推演。
       *
       * 两处取舍写在这里，别当成没有代价：
       * - `\r\n` 与单个 `\r` 归一成 `\n`（与 ProseMirror 自身一致）。
       * - 插入点的 marks 不继承（默认那条路会用 `$context.marks()`）：光标停在加粗态时
       *   粘进来的纯文本不再跟着加粗。发出去的字节不受影响，`getText` 本来就不带 marks。
       *
       * `Slice` 的 `openStart` / `openEnd` 给多少都一样：ProseMirror 拿到之后会用
       * `Slice.maxOpen(normalizeSiblings(...))` 自己重算（`prosemirror-view` 的
       * `parseFromClipboard`）。写成 `maxOpen` 只是照实表达意图。
       */
      clipboardTextParser(text, $context) {
        const { schema } = $context.doc.type;
        const paragraph = schema.nodes.paragraph;
        if (paragraph === undefined) {
          throw new Error('编辑器未装配段落节点。');
        }
        const blocks = text
          .split(/\r\n?|\n/)
          .map((line) => paragraph.create(null, line === '' ? null : schema.text(line)));
        return Slice.maxOpen(Fragment.fromArray(blocks));
      },
      /*
       * **拖文件进输入框。** 与粘贴共用同一条上传，只是挑选规则不看文本
       * （浏览器拖文件时会顺带给一个文件名文本，见 `filesFromDrop`）。
       */
      handleDrop(_view, event) {
        const picked = filesFromDrop(event.dataTransfer ?? {}, Date.now());
        return takeFiles(picked, event, options.current.onFiles);
      },
    },
    onUpdate: ({ editor: current }) => {
      props.onChange(current.getText({ blockSeparator: BLOCK_SEPARATOR }));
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
        setRecipient(mention?: Mention) {
          replaceEditorRecipient(editor, triggerLength(editor), mention);
        },
        focus() {
          editor.commands.focus('end');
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
          editor.commands.setContent(
            composerDocument(text, references || recipientOf(text) !== undefined),
          );
          editor.commands.focus('end');
        },
        serialized() {
          return editor.getText({ blockSeparator: BLOCK_SEPARATOR });
        },
        clear() {
          editor.commands.clearContent();
        },
      };
    },
    [editor],
  );

  // 挂上了就出声一次。**依赖里只有 `editor`**：把回调本身放进去会变成每渲染一次
  // 报一次，而外面那边正是靠它决定"要不要插一枚芯片"。
  useEffect(() => {
    if (editor !== null) {
      readyRef.current?.();
    }
  }, [editor]);

  useEffect(() => {
    if (editor === null) {
      return;
    }
    if (props.text === '' && editor.getText({ blockSeparator: BLOCK_SEPARATOR }) !== '') {
      editor.commands.clearContent();
    }
  }, [editor, props.text]);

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
 * `getText()` 把 mention 节点序列化成 `@skill{research}`——十六个字符，而它在文档里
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
