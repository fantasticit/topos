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

## 未决问题

- 助手那一侧的复制按钮点完**没有任何回响**（`AppTranscript` 里直接 `writeText`，无状态）。
  本 change 不动它，但两侧回响不一致这件事记在这里。

## 已知口子

- 复制走 `navigator.clipboard`；非安全上下文的 webview 里这颗按钮点了不出对勾，
  用户除了"没变化"之外得不到别的解释。摆一句话出来需要一个提示位，本 change 没有做。
