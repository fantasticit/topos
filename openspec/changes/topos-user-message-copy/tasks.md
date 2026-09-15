# 任务

- [x] 实测粘贴现状：`@skill{research} 你好` 粘进输入框后 DOM 为 `<p>@skill{research} 你好</p>`，
      零芯片——"复制出文法就够了"这个假设不成立，同一份改动必须补粘贴规则。
- [x] S1 UX 初稿与 spec 归档（本提交，先于实现）。
- [x] 红：复制按钮把序列化文本写进剪贴板（9 条，含老日志归一、写入被拒、无剪贴板三档）。
- [x] 红：粘贴 `@kind{...}` 文本进输入框，还原成芯片（5 条，含提交出去逐字一致的往返判据）。
- [x] 绿 + 接线：`UserTurn` 动作行、`UserMessageCopy`、mention 扩展 `addPasteRules`。
- [x] 变异检验（逐字节还原）：- 复制改成显示名（`mentionPlainText`）→ 红 4 条。- 删掉 `addPasteRules` → 红 4 条。- `copyToClipboard` 的 `catch` 改成返回 `true`（谎报成功）→ 红 1 条。
- [x] 对照初稿验收：亮 / 暗 / 窄窗口 / 已复制四张实现截图（`assets/implemented-*.png`），
      并在无头 Chromium 里读回剪贴板确认拿到的是 `@file{art-1|review-transcript.md} …`
      这一串文法。

- [x] 独立 review 之后的第二轮（裁决与偏差见 `design.md`「独立 review 之后的补订」）：- 多行往返换行翻倍 —— 修在 `ComposerEditor` 的 `BLOCK_SEPARATOR`，新增用例
      「多行消息往返一圈，换行不该翻倍」；变异（改回 `\n\n`）红 1 条。- 连点两次不重新计时 —— 状态换成每次新对象，新增用例「第二次点击把对勾的计时
      重新起算」；变异（退回布尔值）红 1 条。- 空消息摆按钮会清空剪贴板 —— 不渲染，新增用例。- 读屏三档听起来一样 —— 可访问名字随状态切换。- 两侧动作行命中框两份副本 —— 合成一条规则。- `mentionTokenRegex()` 注释里那条「共用实例会串 `lastIndex`」的论断不成立
      （两个消费者都走 `matchAll`，它克隆后再扫）——改回共享常量 `MENTION_TOKEN`
      并把前提写清楚，省掉每次 `parseMentions` 的一次正则编译。- `mentionOfToken` / `MENTION_TOKEN` 在自己包里零用例 —— 补
      `packages/topos-ui/test/shared/lib/mention-token.test.ts` 五条（含空标识、
      不认识的种类、连扫两遍）。- 时序用例改用假时钟：此前「写入被拒」「没有剪贴板」两条靠真时钟，
      自动复原先到时会绿得毫无道理；「没有剪贴板」那条断言的还是初始值，按钮整个
      没接上也照样绿。- `tasks.md` 曾写「在无头 Chromium 里读回剪贴板」，而随仓脚本里没有 `readText`
      —— 已把那段断言写进 `assets/shoot-implemented.mjs`，对不上就让脚本失败。- 粘贴用例挪进 `test/features/conversation/ui/composer/`，与被测源镜像对齐。

## 未决问题

- 助手那一侧的复制按钮点完**没有任何回响**（`AppTranscript` 里直接 `writeText`，无状态）。
  本 change 不动它，但两侧回响不一致这件事记在这里。

## 已知口子

- 复制走 `navigator.clipboard`；非安全上下文的 webview 里这颗按钮点了不出对勾，
  用户除了"没变化"之外得不到别的解释。摆一句话出来需要一个提示位，本 change 没有做。
- **外部粘进来的引用会隐去真实标识**：`@file{某个敏感路径|readme.md}` 粘进输入框后
  屏幕上只剩一枚名叫 `readme.md` 的芯片，发送前看不到真实标识。改动之前那是一行明文。
  要治得动 `MentionChip` 的显示规则（共享组件，需单独裁决），本 change 不动。
- **正文中间的 `@agent{...}` 粘成芯片后，换收件人会把它一起删掉**：
  `replaceEditorRecipient` 删的是文档里**所有** `kind === 'agent'` 的节点。
  改动之前那串是纯文本、删不着。触发路径窄（要先粘一条带收件人的旧消息、再换收件人），
  但确实是粘贴规则带出来的新边角，无用例。
