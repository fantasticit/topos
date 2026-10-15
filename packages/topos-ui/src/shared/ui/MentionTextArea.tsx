import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';

import { segmentsOf, type Mention } from '../lib/mention.js';
import { createMentionExtension } from './mention-extension.js';
import { PLAIN_TEXT_BLOCK_SEPARATOR, plainTextClipboard } from './plain-text-clipboard.js';
import styles from './mention-text-area.module.css';

/**
 * **一格能把 mention 画成芯片的多行输入。**
 *
 * ## 它为什么存在
 *
 * `@guide{research}` 这串东西是 mention 的**唯一文法**（`mention.ts`），提交给模型、
 * 写进用户消息、历史 hydrate 走的都是它。对话框那一侧一直把它画成芯片（Tiptap 的
 * mention 节点），而定时任务的提示词格是一个 `Input.TextArea`——**纯文本框画不出芯片**，
 * 于是同一串东西在两个地方长得完全不一样：用户在「技能」菜单里选一个，输入框里冒出来
 * 的是一串 `@guide{research}` 源码。他没有理由知道那是一个引用而不是自己打错的字，
 * 而删掉它的一半（`@guide{research`）会让这条任务在执行时把那串残文当正文发给模型。
 *
 * ## 为什么不是直接用 `ComposerEditor`
 *
 * 那一份带着对话框自己的三样：写死的占位语（「输入任务描述；@ 引用文件…」）、
 * Enter 发送、粘贴/拖放文件走上传。三样在一张表单里**都是错的**——尤其 Enter：
 * 表单里那一下要的是换行。而且它**不 hydrate 初始正文**（只在 `text === ''` 时清空），
 * 打开一条已经存好的任务时那格会是空的。
 *
 * 共用的是**芯片与文法**：同一个 `createMentionExtension()`、同一个 `segmentsOf`。
 * 两处的芯片因此是同一枚，不会各自漂移。
 *
 * ## 换行怎么算
 *
 * 进来的时候一行一个段落，出去的时候 `blockSeparator: '\n'`——与 `AssetSourceEditor`
 * 同一条约定。少了这一格，一段三行的提示词存回去会粘成一行。
 */
export interface MentionTextAreaHandle {
  focus(): void;
  insertMention(mention: Mention): void;
  clear(): void;
}

export function MentionTextArea(props: {
  text: string;
  onChange: (text: string) => void;
  /** 读屏要读得出这一格是什么。**必填**：一个没有名字的 contenteditable 读出来是"编辑区"。 */
  label: string;
  /** 用例与样式挂钩用的属性名（形如 `data-automation-prompt`）。 */
  hook?: string | undefined;
  placeholder?: string | undefined;
  onKey?: ((event: KeyboardEvent) => boolean) | undefined;
  ref?: Ref<MentionTextAreaHandle | null>;
}) {
  /**
   * **本组件自己发出去、还没等到回声的那几次变更。**
   *
   * 它存在的理由是一次实测的字符丢失：打「汇总昨天的进展。」，交出去的是「汇总天进。」。
   *
   * 环是这样的——`onUpdate` 交出去的那一下会让外面重渲染，而回灌那道 effect 是
   * **passive** 的，跑在下一次绘制之后；用户打字快过这一趟，第二个字已经进了 ProseMirror，
   * 而第一个字触发的那次 effect 这时才拿着**落后一拍**的 `props.text` 醒过来，看见
   * 「编辑器里的正文和递进来的不一样」就把文档倒回去——于是隔一个字吞一个。
   *
   * 光比值分不出这两件事：「外面换了正文」与「这是我自己刚发出去的那一下的回声」，
   * 在 effect 里长得一模一样。所以记数：一次 `onUpdate` 记一笔，一次 effect 消一笔，
   * 手上还有欠账时那次不一致一律当回声看。两边对齐时把账清零，**自愈**——外面收下了
   * 变更却没让 `text` 变（比如它自己做了归一化）时，这笔账不会一直挂着。
   */
  const echoes = useRef(0);
  const onChange = useRef(props.onChange);
  onChange.current = props.onChange;
  const onKey = useRef(props.onKey);
  onKey.current = props.onKey;
  /*
   * 扩展只在建编辑器那一下装一次，而占位语是 props。读 ref 而不是闭包捕获，
   * 否则换了文案要重建整个编辑器——用户手上那份草稿会跟着没。
   */
  const placeholder = useRef(props.placeholder);
  placeholder.current = props.placeholder;
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      /*
       * 与对话框同一套裁剪：这一格收的是一段任务说明，不是 markdown 文档。
       * 留着标题与列表的话，用户打一个 `- ` 就会掉进一个他没想进的列表，
       * 而存回去的纯文本里那个 `- ` 已经不在了。
       */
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
      /*
       * **占位语归 ProseMirror 画，不许再拿一层浮层盖上去。**
       *
       * 此前这一格的占位语是组件自己渲染的一个 `position: absolute; z-index: 1` 的
       * `<span>`，摞在可编辑层上面。它有一个不是"样式没调好"级别的后果：**光标被盖住**。
       * 光标由浏览器画在可编辑元素自己那一层，而那个浮层在它上面；两者原先错开 1px
       * （占位语 `left: 12px`、正文 `padding-left: 11px`），缝里还能漏出一条，等到
       * 定时任务那一栏把内边距收成 0、占位语也挪到 `left: 0`，两层**逐像素重合**，
       * 空态下点进去那根光标整个消失——用户报过三次。
       *
       * 给可编辑层也抬一档 `z-index` 能让它赢，但那是在**用层叠顺序去修一个本来就不该
       * 存在的遮挡**：占位语从来不是"另一块内容"，它是这一格空着时的样子。Tiptap 自己
       * 的 `Placeholder` 把它画成空段落上的 `::before` 装饰，和正文在同一层、同一个
       * 盒子里，`pointer-events: none`、`height: 0`，光标画在它前面是排版的自然结果，
       * 不靠任何一条 `z-index`。对话框那一侧（`ComposerEditor`）一直走的就是这一份。
       */
      Placeholder.configure({
        placeholder: () => placeholder.current ?? '',
      }),
      createMentionExtension(),
    ],
    content: promptDocOf(props.text),
    // 粘进来按单个换行拆段、复制出去按单个换行合段（`plainTextClipboard` 的注释说明为什么）。
    coreExtensionOptions: plainTextClipboard.coreExtensionOptions,
    editorProps: {
      ...plainTextClipboard.editorProps,
      attributes: {
        class: styles.surface ?? '',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': props.label,
        ...(props.hook === undefined ? {} : { [props.hook]: 'true' }),
      },
      handleKeyDown(_view, event) {
        return onKey.current?.(event) === true;
      },
    },
    onUpdate: ({ editor: current }) => {
      echoes.current += 1;
      onChange.current(current.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR }));
    },
  });

  useImperativeHandle<MentionTextAreaHandle | null, MentionTextAreaHandle | null>(
    props.ref,
    () => {
      if (editor === null) {
        return null;
      }
      return {
        focus() {
          editor.commands.focus('end');
        },
        insertMention(mention) {
          const eaten = triggerLength(editor);
          const at = editor.state.selection.from;
          editor
            .chain()
            .focus()
            .deleteRange({ from: at - eaten, to: at })
            .insertContent({ type: 'mention', attrs: mention })
            .insertContent(' ')
            .run();
        },
        clear() {
          editor.commands.clearContent();
        },
      };
    },
    [editor],
  );

  /*
   * **外面改了才回灌，自己敲出来的那一下不回灌**（技能菜单往正文里追加一段引用，
   * 走的就是"外面改了"这一支）。
   *
   * 两道闸缺一不可：两边一样就什么都不做（否则每一次按键都走一遍 `setContent`，
   * 光标当场跳到文首）；不一样但手上还欠着回声，那次不一致就是上面 `echoes` 里
   * 写的那个落后一拍的形态，同样不动。
   *
   * `emitUpdate: false`：回灌不是一次用户编辑，让它再喊一遍 `onChange` 只会把外面
   * 那份状态原样写回去，而且会自己给自己记一笔回声。
   */
  useEffect(() => {
    if (editor === null) {
      return;
    }
    if (editor.getText({ blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR }) === props.text) {
      echoes.current = 0;
      return;
    }
    if (echoes.current > 0) {
      echoes.current -= 1;
      return;
    }
    editor.commands.setContent(promptDocOf(props.text), { emitUpdate: false });
  }, [editor, props.text]);

  /*
   * 占位语换了文案时踢一次空事务，让 `Placeholder` 重算装饰。
   * **不重建编辑器**——重建会把用户手上那份草稿一起丢掉（`ComposerEditor` 同一条）。
   */
  useEffect(() => {
    if (editor !== null) {
      editor.view.dispatch(editor.state.tr);
    }
  }, [editor, props.placeholder]);

  return (
    <div className={styles.host} data-mention-host="">
      <EditorContent editor={editor} />
    </div>
  );
}

function triggerLength(editor: Editor): number {
  const { selection, doc } = editor.state;
  const before = doc.textBetween(selection.$from.start(), selection.from, '\n', '￼');
  return /(?:^|\s)(@\S*)$/u.exec(before)?.[1]?.length ?? 0;
}

/**
 * 一段带 mention 的正文 → Tiptap 文档。
 *
 * 一行一个段落；每行里 `segmentsOf` 切出来的 mention 那一段变成一个节点，其余是文本。
 * **空段落不许带空的 `content`**：ProseMirror 对 `content: []` 的段落会抛
 * "Empty text nodes are not allowed"，而空行在一段提示词里再常见不过。
 */
function promptDocOf(text: string): JSONContent {
  return {
    type: 'doc',
    content: text.split('\n').map((line) => {
      const parts = segmentsOf(line)
        .map((part) =>
          part.type === 'mention'
            ? { type: 'mention', attrs: { ...part.mention } }
            : { type: 'text', text: part.text },
        )
        .filter((node) => node.type !== 'text' || node.text !== '');
      return parts.length === 0 ? { type: 'paragraph' } : { type: 'paragraph', content: parts };
    }),
  };
}
