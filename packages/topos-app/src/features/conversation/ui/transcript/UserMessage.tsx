import type { ReactNode } from 'react';

import { parseMentions, serializeMention } from '@/shared/lib/mention.js';
import { skillCapsuleOf } from '@/shared/lib/slash.js';
import { MentionText } from '@/shared/ui/MentionText.js';

/**
 * 用户说过的那句话，在转录里的样子。
 *
 * ## 与别处走同一条渲染
 *
 * 此前这里挂的是一个**只读 Tiptap 编辑器**：带 mention 的走编辑器、不带的直出裸字符串，
 * 而侧栏、工作栏、任务清单三处走的是 `MentionText`。同一枚芯片两条产生路径，排版细节
 * 迟早分叉；而"带不带 mention 走不同的渲染"更是让同一个气泡有两种行距。
 *
 * 现在统一到 `MentionText`。**芯片长相一个像素都没变**——编辑器那条经 `MentionNodeView`
 * 渲染的本来就是同一个 `MentionChip`。少掉的是转录里每条用户消息一个编辑器实例：
 * 那是一整套 ProseMirror 状态机，用来显示一行不能编辑的字。
 *
 * ## 换行归 CSS 管
 *
 * 换行不在这里拆成 `<br>`：HTML 折叠空白是**呈现**规则，`white-space: pre-wrap`
 * 是它的正解（气泡那一处，`app-transcript.module.css`）。在这里拆节点等于把一条排版
 * 规则搬进数据层，而且拆出来的结构还要再跟 `\r\n` 之类打交道。
 *
 * 编辑器那条路上这个 bug 同样在：`docOf` 把整段文本塞进**一个**段落节点，
 * ProseMirror 也不会把 `\n` 变成换行——所以那不是"编辑器渲染得更好"，是两边都错。
 */
export function UserMessage(props: { text: string; onOpenFile?: (id: string) => void }): ReactNode {
  return (
    <MentionText
      text={hydrateUserText(props.text)}
      {...(props.onOpenFile === undefined ? {} : { onOpenFile: props.onOpenFile })}
    />
  );
}

/**
 * 老日志里的技能胶囊补成 mention。
 *
 * 那时提交上去的是 `skill:<id> 正文` 这种形态，没有 `@skill{...}`。不补的话，
 * 同一份技能在新旧两段对话里一个是芯片、一个是裸文本。
 *
 * **导出是给复制按钮用的**：屏幕上画的和剪贴板里那一串必须出自同一次归一，否则老日志
 * 复制出去的会是另一套记法——屏幕上是芯片，粘出来是 `/research`。
 */
export function hydrateUserText(text: string): string {
  if (parseMentions(text).length > 0) {
    return text;
  }
  const capsule = skillCapsuleOf(text);
  if (capsule === undefined) {
    return text;
  }
  const token = serializeMention({
    kind: 'skill',
    id: capsule.skillId,
    label: capsule.skillId,
  });
  return capsule.rest === '' ? token : `${token} ${capsule.rest}`;
}
