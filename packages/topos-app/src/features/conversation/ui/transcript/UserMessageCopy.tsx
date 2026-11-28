import { type ReactNode } from 'react';

import { MessageCopyButton } from '@/features/conversation/ui/transcript/MessageCopyButton.js';
import { hydrateUserText } from '@/features/conversation/ui/transcript/UserMessage.js';

/**
 * 把这条用户消息**按输入框的文法**放进剪贴板。
 *
 * ## 为什么不能靠划选
 *
 * 气泡里的扩展能力、文件、专家都是芯片，划选复制拿到的是芯片上的**显示名**
 * （`ai-nslide-skill`、`notes.md`）。那串字粘回输入框就是一行裸文本：引用没了，
 * 模型再也收不到那次点名——而屏幕上读起来跟原句一模一样，用户不会发现自己丢了什么。
 *
 * 所以这里交出去的是结构化 mention 文本，与 `MentionText` 画的是**同一次归一**
 * （`hydrateUserText`）：屏幕上是什么，剪贴板里就能变回什么。粘回来还原成芯片那一半
 * 归 mention 扩展的粘贴规则管。
 *
 * **这一层只管"交出去的是哪段字"**；回响那一套（对勾、自行复原、失败不谎报、乱序决议
 * 只认最后一次）在 `MessageCopyButton` 里，与助手那一侧共用同一份。
 */
export function UserMessageCopy(props: { text: string; messageId: string }): ReactNode {
  return (
    <MessageCopyButton
      text={hydrateUserText(props.text)}
      messageId={props.messageId}
      label="复制这条消息"
      copiedLabel="已复制这条消息"
      marker={{ 'data-copy-user-message': 'true' }}
    />
  );
}
