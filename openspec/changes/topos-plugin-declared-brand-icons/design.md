## 方案

### 为什么不是「插件在每条消息里带图」

`product` 种子已经是现成的不透明键，插件只需要把「种子 → 图」登记一次。每帧带图会把同一份 2 KB 的 SVG 写进会话日志
成百上千次；而清单声明随目录整份发给界面一次，且能在插件停用后的历史回放里继续画。

### 契约

```jsonc
"declares": {
  "brandIcons": [
    { "id": "alpha", "src": "data:image/svg+xml;base64,...", "darkSrc": "data:image/svg+xml;base64,..." }
  ]
}
```

- `id`：`^[a-z][a-z0-9-]{0,31}$`，同一清单内不得重复；平台不解释它。
- `src` / `darkSrc`：内嵌 data URI，≤ 16 KB；`darkSrc` 缺省即两档同图。
- 没有「尺寸 / 单色」字段：尺寸由使用处（槽）定，平台不替插件猜；单色图标由插件自己给一份暗色档。
- 种子冲突：多个插件声明同一 `id` 时按目录顺序先到先得（平台不做仲裁，也不解释谁对）。

### 平台渲染

`BrandIcon({ seed, fallback, size })`：查表命中画 `<img>`（有暗色档时并置两张，由 `[data-scheme]` 切换显示），
未命中画 `fallback`。外链与非图像一律不画。

### 无声明时的降级

| 使用处                   | 占位       |
| ------------------------ | ---------- |
| 转录里另一位发言者的头像 | 终端图标   |
| `@` 菜单的 Agent 候选    | 机器人图标 |

### 团队插件自己的界面

团队插件的界面（成员卡、协作面板徽标）是插件自带的 bundle，不经平台目录取图；`AgentProductIcon` 迁入该插件，
CSS 反相规则本来就在插件自己的样式里，随之保留。

## UX 初稿

- 屏幕编号 BI-1，版本 v1，日期 2026-10-17，状态：已确认（用户裁决要求视觉不变）。设计源：
  `assets/brand-icons-before-after.html`（可编辑源）→ `assets/brand-icons-before-after.png`。

![BI-1 品牌图标 修改前后（亮 / 暗）](assets/brand-icons-before-after.png)

- 入口与动作：无新入口、无新交互；图标出现处为转录发言者头像与 `@` 菜单候选行。
- 状态：声明命中（亮 / 暗）、未声明（通用占位）、外链或损坏的声明（按未声明处理）。
- 验收映射：BI-1 → `brand-icon.test.tsx`（命中 / 暗色档 / 未声明 / 外链）、`speech-turn-card.test.tsx`、
  `composer-mention-sources.test.tsx`；亮暗两档图像由清单声明直接给出，暗色档的 Codex 沿用改前反相后的同一画面。
- 已知的观感问题（不在本次范围，需产品拍板）：暗色档 Codex 是改前 `filter: invert(1)` 的结果，黑底黄绿渐变，
  与品牌色不符；本次保持逐像素不变，之后只需改插件清单里的 `darkSrc`。
