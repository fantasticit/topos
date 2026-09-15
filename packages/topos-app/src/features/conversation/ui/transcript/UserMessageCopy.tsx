import { Button } from 'antd';
import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { hydrateUserText } from '@/features/conversation/ui/transcript/UserMessage.js';
import styles from '@/features/conversation/ui/transcript/app-transcript.module.css';
import { copyToClipboard } from '@/shared/lib/clipboard.js';

/** 对勾停多久。够看清，又短到下一次点击时按钮已经回到"可以点"的样子。 */
const COPIED_MS = 1600;

/**
 * 把这条用户消息**按输入框的文法**放进剪贴板。
 *
 * ## 为什么不能靠划选
 *
 * 气泡里的技能、文件、专家都是芯片，划选复制拿到的是芯片上的**显示名**
 * （`ai-nslide-skill`、`notes.md`）。那串字粘回输入框就是一行裸文本：引用没了，
 * 模型再也收不到那次点名——而屏幕上读起来跟原句一模一样，用户不会发现自己丢了什么。
 *
 * 所以这里交出去的是 `@skill{ai-nslide-skill} …`，与 `MentionText` 画的是**同一次归一**
 * （`hydrateUserText`）：屏幕上是什么，剪贴板里就能变回什么。粘回来还原成芯片那一半
 * 归 mention 扩展的粘贴规则管。
 *
 * ## 回响与它的边界
 *
 * 复制**必须有回响**，否则用户会连点三次仍不确定剪贴板里有没有东西；换图标即可，
 * 不必多一行字。但**写进去了才摆那个对勾**——非安全上下文的 webview 里
 * `navigator.clipboard` 整个不在，一个骗人的"已复制"比没有回响更糟。
 */
export function UserMessageCopy(props: { text: string }): ReactNode {
  /*
   * **每次复制都是一个新对象，不是一个布尔值。**
   *
   * 布尔值的写法在"连点两次"上是坏的：第二次写进去的 `true` 与当前值相等，React 直接
   * 跳过重渲染，下面这个 effect 的依赖也就没变、不会重跑——于是第一次点击起的那个
   * 1.6 秒定时器仍在走，用户第二次点完可能只看见对勾闪一下就没了。新对象每次都不等，
   * 计时从第二次点击重新起算。
   */
  const [copy, setCopy] = useState<{ readonly ok: boolean }>({ ok: false });
  const attempts = useRef(0);
  /*
   * 对勾自己会翻回去。同一句话会被复制第二次、第三次，而一颗永远停在对勾上的按钮
   * 答不出"这一次点到底生效了没有"。
   */
  useEffect(() => {
    if (!copy.ok) {
      return undefined;
    }
    const timer = setTimeout(() => setCopy({ ok: false }), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copy]);
  return (
    <Button
      type="text"
      data-copy-user-message="true"
      data-copied={String(copy.ok)}
      /*
       * 读屏用户得不到图标那一格，所以**成功与否写在名字里**：只换形状与颜色的话，
       * 他按下去之后听到的和什么都没发生时一模一样，而这颗按钮的全部降级语义
       *（写进去了才认）恰恰在那一格上。
       */
      aria-label={copy.ok ? '已复制这条消息' : '复制这条消息'}
      icon={copy.ok ? <Check size={14} className={styles.copiedIcon} /> : <Copy size={14} />}
      onClick={() => {
        /*
         * **只认最后一次点击的结果。** 写剪贴板是个 promise，连点两次时谁先决议由平台
         * 说了算；不记这个序号的话，先点那一次的结果后到就会盖掉后点那一次——屏幕上
         * 表现为"刚点完的这一下没生效"，而两次点的是同一颗按钮、同一段话。
         */
        attempts.current += 1;
        const attempt = attempts.current;
        void copyToClipboard(hydrateUserText(props.text)).then((ok) => {
          if (attempts.current === attempt) {
            setCopy({ ok });
          }
        });
      }}
    />
  );
}
