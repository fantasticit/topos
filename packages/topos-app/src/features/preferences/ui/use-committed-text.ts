import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';

/**
 * 一个**敲完才生效**的文本框：输入期间只动本地草稿，回车或失焦才把值交出去。
 *
 * ## 为什么不是防抖
 *
 * 外观里那两个字体框此前是 `onChange` 直接推送，每一次按键都触发两件重活——整页
 * 重写 `:root` 的字体变量并重绘，以及往盘上推一次设置。敲一个中文词（每个字先出
 * 拼音再出汉字）就是十几轮。
 *
 * 防抖能把轮数压下来，但**治不了这里真正的毛病**：`font` 是一串 CSS font-family，
 * 敲到一半的 `Pweiwei'r微软ya雅黑` 不是任何一个能用的值，把它写进 `:root` 只会让
 * 整页先塌到后备字体再弹回来。所以判据是「敲字期间一次都不交」，不是「少交几次」。
 *
 * ## 外面改了值怎么办
 *
 * 换主题、灌回设置都会从外面改这一格，那时框里必须跟上——否则用户换了主题、屏幕
 * 已经是新字体，而这个框还停在旧值上，框里的字与眼前的界面不是一回事。
 *
 * 判据用**「外面那个值变没变」**（`seen`），不是「有没有焦点」：输入期间 `value`
 * 压根不动（这正是本 hook 的效果），所以草稿不会被自己的按键冲掉；而外面真改了
 * 值时，那是一次比半截草稿更该赢的事实。
 */
export function useCommittedText(
  value: string,
  commit: (next: string) => void,
): {
  readonly value: string;
  readonly onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  readonly onBlur: () => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
} {
  const [draft, setDraft] = useState(value);
  const seen = useRef(value);
  if (seen.current !== value) {
    /* 渲染期间同步派生状态：React 对「props 变了要跟着改 state」给的就是这条路子。 */
    seen.current = value;
    setDraft(value);
  }
  const hand = (next: string): void => {
    if (next !== value) {
      commit(next);
    }
  };
  return {
    value: draft,
    onChange: (event) => {
      setDraft(event.target.value);
    },
    onBlur: () => {
      hand(draft);
    },
    onKeyDown: (event) => {
      if (event.key === 'Enter') {
        hand(draft);
        return;
      }
      if (event.key === 'Escape') {
        /* 敲错了要有一条退路：撤回到外面那个值，此后失焦也不会再交出去。 */
        setDraft(value);
      }
    },
  };
}
