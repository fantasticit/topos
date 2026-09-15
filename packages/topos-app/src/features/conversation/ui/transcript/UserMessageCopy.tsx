import { Button } from 'antd';
import { Check, Copy } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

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
  const [copied, setCopied] = useState(false);
  /*
   * 对勾自己会翻回去。同一句话会被复制第二次、第三次，而一颗永远停在对勾上的按钮
   * 答不出"这一次点到底生效了没有"。
   */
  useEffect(() => {
    if (!copied) {
      return undefined;
    }
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      type="text"
      data-copy-user-message="true"
      data-copied={String(copied)}
      aria-label="复制这条消息"
      icon={copied ? <Check size={14} className={styles.copiedIcon} /> : <Copy size={14} />}
      onClick={() => {
        void copyToClipboard(hydrateUserText(props.text)).then(setCopied);
      }}
    />
  );
}
