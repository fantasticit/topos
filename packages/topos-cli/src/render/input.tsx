/**
 * 常驻输入区（design D4、tasks 3.1）。
 *
 * 一条纪律压过其余所有取舍：**模型正在吐字时，输入框仍然可编辑，且已键入的内容
 * 不被重绘冲掉。**
 *
 * 它落地成两件具体的事：
 *
 *  1. **草稿是组件自己的状态**，不是从上面传下来的值。流式输出每帧都在改上层状态，
 *     草稿若跟着往下传，一次重绘就会把用户打了一半的话按回旧值——而这件事在
 *     "每秒几十帧"的场景里等于输入框根本不能用。
 *  2. **输入框从不卸载。** 应答面板抢走按键时它只是 `isActive={false}`（草稿还在），
 *     而不是被条件渲染掉：卸载即丢草稿，而那正是用户刚打了一半的那句话。
 *
 * **ink 6 没有 `usePaste`**（为支持 Node 20 从 7 降下来的代价），多行粘贴因此靠
 * `useInput` 自己分辨：一次回调里拿到多于一个字符，那就是粘贴而不是敲键——
 * 敲键一次只来一个。这条判据对回车尤其要紧：粘贴进来的换行必须进正文，
 * 单独敲下的回车才是提交。这与 `prompt.tsx` 用的是同一条判据，且必须保持一致。
 */
import { Box, Text, useInput } from 'ink';
import { useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { INPUT_GLYPHS, INPUT_ROW } from './theme.js';

/** 一次输入的字符上限。一句话不是一份文档；粘贴超限时截断而不是崩。 */
export const DRAFT_LIMIT = 16_000;

export interface InputKeyFacts {
  readonly return: boolean;
  readonly backspace: boolean;
  readonly delete: boolean;
  readonly ctrl: boolean;
}

export interface InputKeyResult {
  /** 新草稿。缺省表示草稿没变。 */
  readonly draft?: string;
  /** 该提交的内容。有它就表示"这一句说完了"。 */
  readonly submit?: string;
}

/**
 * 一次按键（或一次粘贴）落在草稿上的结果。
 *
 * 抽成纯函数：键位映射是本模块唯一有分支的逻辑，而写在钩子里就只能靠渲染整棵树来测。
 *
 * **带 Ctrl 的按键一律不落进草稿。** 它们是给上层的（中断、展开），
 * 在这里被当成字符追加进去，用户会看到自己的话里凭空多出一个字母。
 */
export function applyInputKey(draft: string, input: string, key: InputKeyFacts): InputKeyResult {
  const pasted = input.length > 1;
  if (key.ctrl && !pasted) {
    return {};
  }
  if (key.return && !pasted) {
    return { submit: draft, draft: '' };
  }
  if ((key.backspace || key.delete) && !pasted) {
    return { draft: [...draft].slice(0, -1).join('') };
  }
  if (input === '') {
    return {};
  }
  // 粘贴进来的换行进正文（\r\n 与 \r 一并归一），敲下的回车才是提交。
  const text = pasted ? input.replace(/\r\n?/gu, '\n') : input;
  return { draft: `${draft}${text}`.slice(0, DRAFT_LIMIT) };
}

export interface ReplInputProps {
  readonly ascii: boolean;
  /** 提交一句。空串也会送上来——由上层决定"空行不起运行"。 */
  readonly onSubmit: (text: string) => void;
  /** 是否接收按键。应答面板打开时交出按键，但**草稿仍然留着**。 */
  readonly active?: boolean;
  /** 占位提示。它不是装饰：命令的发现性靠界面。 */
  readonly placeholder?: string;
}

/** 草稿的可读形态：空时占位前带块光标；非空时光标在末尾。 */
export function draftLine(draft: string, placeholder: string, ascii: boolean): string {
  const cursor = ascii ? INPUT_GLYPHS.cursor.ascii : INPUT_GLYPHS.cursor.glyph;
  // 多行草稿在一行里显示成 ⏎，否则输入框会随粘贴进来的内容一起长高，
  // 把下面的状态栏顶出屏幕——而输入框与状态栏都是"永远在那儿"的东西。
  const flat = draft.replace(/\n/gu, ascii ? '\\n' : '⏎');
  return draft === '' ? `${cursor}${placeholder}` : `${flat}${cursor}`;
}

/**
 * 底部常驻输入框。
 *
 * 浅灰底 + padding：与黑底对话区切开；块光标落在条内，不贴边。
 */
export function ReplInput(props: ReplInputProps): ReactElement {
  const [draft, setDraft] = useState('');
  /**
   * 草稿的**同步**副本。
   *
   * 没有它，同一批里到达的两个按键会读到同一个旧草稿：ink 用 React 的批处理提交
   * 状态，而按键回调是同步连着来的（打字快、或者一个转义序列被拆成两次回调）。
   * 于是 `一` 之后紧跟的回车会提交一个空串——**用户打的字凭空消失**。
   * 这不是理论风险：本文件的用例就是先红后绿地把它逼出来的。
   */
  const draftRef = useRef('');
  const placeholder = props.placeholder ?? '说点什么，/ 看命令';

  useInput(
    (input, key) => {
      const result = applyInputKey(draftRef.current, input, key);
      if (result.draft !== undefined) {
        draftRef.current = result.draft;
        setDraft(result.draft);
      }
      if (result.submit !== undefined) {
        props.onSubmit(result.submit);
      }
    },
    { isActive: props.active ?? true },
  );

  const glyph = props.ascii ? INPUT_GLYPHS.prompt.ascii : INPUT_GLYPHS.prompt.glyph;
  const cursor = props.ascii ? INPUT_GLYPHS.cursor.ascii : INPUT_GLYPHS.cursor.glyph;
  const empty = draft === '';
  const flat = draft.replace(/\n/gu, props.ascii ? '\\n' : '⏎');

  return (
    <Box
      width="100%"
      marginTop={1}
      paddingX={INPUT_ROW.paddingX}
      paddingY={INPUT_ROW.paddingY}
      backgroundColor={INPUT_ROW.background}
    >
      <Text color={INPUT_ROW.muted}>{glyph} </Text>
      {empty ? (
        <>
          <Text color={INPUT_ROW.foreground}>{cursor}</Text>
          <Text color={INPUT_ROW.muted}>{placeholder}</Text>
        </>
      ) : (
        <Text color={INPUT_ROW.foreground}>
          {flat}
          {cursor}
        </Text>
      )}
    </Box>
  );
}
