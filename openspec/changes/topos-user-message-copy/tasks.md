# 任务

- [x] 实测粘贴现状：`@skill{research} 你好` 粘进输入框后 DOM 为 `<p>@skill{research} 你好</p>`，
      零芯片——"复制出文法就够了"这个假设不成立，同一份改动必须补粘贴规则。
- [x] S1 UX 初稿与 spec 归档（单独一个提交，先于实现）。
- [x] 红：复制按钮把序列化文本写进剪贴板（含老日志归一、写入被拒、无剪贴板三档）。
- [x] 红：粘贴 `@kind{...}` 文本进输入框，还原成芯片（含提交出去逐字一致的往返判据）。
- [x] 绿 + 接线：`UserTurn` 动作行、`UserMessageCopy`、mention 扩展 `addPasteRules`。
- [x] 变异检验（每次改坏一处、跑用例、逐字节还原）：
  - 复制改成显示名（`mentionPlainText`）→ 红 4 条。
  - 删掉 `addPasteRules` → 红 4 条。
  - `copyToClipboard` 的 `catch` 改成返回 `true`（谎报成功）→ 红 1 条。
  - 段落分隔改回 `\n\n` → 补上 `clipboardTextParser` 之后是**红 3 条**（当初只有一条
    往返用例时红 1 条，这里记的是现在这份用例集的事实）。
  - 已复制状态退回布尔值 → 红 1 条。
  - 删掉 `clipboardTextParser` → 红 2 条。
  - 去掉复制的尝试序号 → 红 1 条。
  - 去掉 `coreExtensionOptions.clipboardTextSerializer` → 红 1 条。
- [x] 对照初稿验收：亮 / 暗 / 窄窗口 / 已复制四张实现截图（`assets/implemented-*.png`）。
      `assets/shoot-implemented.mjs` 末尾把剪贴板读回来**逐字比对**那一句，对不上就让脚本失败。

## 第一轮独立 review 之后

裁决与偏差见 `design.md`「独立 review 之后的补订」。

- [x] 多行往返换行翻倍 —— 修在 `ComposerEditor` 的 `BLOCK_SEPARATOR`，新增往返用例。
- [x] 连点两次不重新计时 —— 已复制状态换成每次一个新对象，新增用例。
- [x] 空消息摆按钮会清空剪贴板 —— 不渲染那颗按钮，新增用例。
- [x] 复制成功与否没有进可访问名字 —— 名字随状态切换（**只分两档**，见下「已知口子」）。
- [x] 两侧动作行的命中框是两份副本 —— 合成一条规则。
- [x] `mentionTokenRegex()` 注释里「共用实例会串 `lastIndex`」的论断不成立（两个消费者都走
      `matchAll`，它克隆后再扫）—— 改回共享常量 `MENTION_TOKEN` 并把前提写清楚。
- [x] `mentionOfToken` / `MENTION_TOKEN` 在自己包里零用例 —— 补
      `packages/topos-ui/test/shared/lib/mention-token.test.ts` 五条。
- [x] 时序用例改用假时钟：此前「写入被拒」「没有剪贴板」两条靠真时钟，自动复原先到时会
      绿得毫无道理；「没有剪贴板」那条断言的还是初始值，按钮整个没接上也照样绿。
- [x] `tasks.md` 曾写「读回剪贴板」而随仓脚本里没有 `readText` —— 已补进脚本。
- [x] 粘贴用例挪进 `test/features/conversation/ui/composer/`，与被测源镜像对齐。

## 第二轮独立 review 之后

- [x] **上一轮的修复只对齐了接缝的一端**：ProseMirror 自己的粘贴解析器用
      `text.split(/(?:\r\n?|\n)+/)`（`+` 量词把连续换行折成一次分割），于是改完之后
      「翻倍」变成了「吞掉空行」——而段落之间空一行是写 prompt 最常见的形态。
      补 `clipboardTextParser` 按单个换行拆段（空行保留成空段落），三者逐字互逆。
- [x] 上一轮那条往返用例的样本不带空行，杀不死真正的缺陷 —— 补两条带空行的往返用例。
- [x] 已复制的计时以 promise 决议为准而不是以点击为准 —— 记尝试序号，只认最后一次点击的
      结果，新增「两次点击乱序决议时只认最后一次」。
- [x] 账面与事实有出入两处：`tasks.md` 把「读屏三档」记成全修（实际只分两档）、
      脚本的剪贴板断言比声称的弱（只查两个子串）—— 两处都已订正。
- [x] `tasks.md` 的嵌套条目被压成一行、渲染不出列表 —— 重排。

## 第三轮独立 review 之后

- [x] **接缝是四端不是三端**：tiptap 无条件挂着 `ClipboardTextSerializer`，缺省用两个换行
      接段落。从输入框选中一段带空行的正文复制出去（粘到终端、别的 app、或纯文本粘贴），
      每个空行都会膨胀。配上 `coreExtensionOptions.clipboardTextSerializer` 并补用例。
- [x] 注释里三处说法订正：`Slice.maxOpen` 的开合度其实会被 ProseMirror 自己重算（不是
      "选对了"）；`\r\n` 归一与插入点 marks 不继承这两处取舍此前没写出来；
      `paragraph` 缺席时那个 `throw` 不可达，不按"防御"记账。
- [x] 变异清单里「段落分隔改回 `\n\n` → 红 1 条」已过期（现在是红 3 条）—— 订正。

## 未决问题

- 助手那一侧的复制按钮点完**没有任何回响**（`AppTranscript` 里直接 `writeText`，无状态）。
  本 change 不动它，但两侧回响不一致这件事记在这里。

## 已知口子

- 复制走 `navigator.clipboard`；非安全上下文的 webview 里这颗按钮点了不出对勾，
  用户除了"没变化"之外得不到别的解释。摆一句话出来需要一个提示位，本 change 没有做。
- **可访问名字只分两档**（`复制这条消息` / `已复制这条消息`）：「写入被拒」与「根本没有
  剪贴板」落在同一个名字上，读屏听起来与"什么都没发生"一样。要分三档得先有一处能说
  人话的提示位——与上一条是同一笔欠账。`aria-label` 的变化也不在 live region 里，
  是否播报取决于读屏实现。
- **外部粘进来的引用会隐去真实标识**：`@file{某个敏感路径|readme.md}` 粘进输入框后
  屏幕上只剩一枚名叫 `readme.md` 的芯片，发送前看不到真实标识。改动之前那是一行明文。
  要治得动 `MentionChip` 的显示规则（共享组件，需单独裁决），本 change 不动。
- **同一条接缝在另外两个编辑器上仍是坏的，本 change 不动它们**（范围之外，且它们的
  缺陷先于本 change 就在）：`AssetSourceEditor`（技能源码 / 专家 JSON）与
  `MentionTextArea`（定时任务提示词、协作输入框）用的是与 `composerDocument` 逐字相同的
  拆合规则，却都没有 `clipboardTextParser`，所以粘进去时空行照样被吞。
  **`AssetSourceEditor` 那处更重**：它的头注释自己写着「YAML 头、缩进、空行都是正文的
  一部分」，而把一份 SKILL.md 粘进去再保存，markdown 的段落结构会被静默改写后落盘。
  修法与这里逐字相同（一条 `clipboardTextParser`），但那是另一件事、另一个 PR。
- **正文中间的 `@agent{...}` 粘成芯片后，换收件人会把它一起删掉**：
  `replaceEditorRecipient` 删的是文档里**所有** `kind === 'agent'` 的节点。
  改动之前那串是纯文本、删不着。触发路径窄（要先粘一条带收件人的旧消息、再换收件人），
  但确实是粘贴规则带出来的新边角，无用例。
