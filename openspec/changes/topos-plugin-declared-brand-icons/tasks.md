## 任务

- [x] UX 初稿（BI-1）与 design 就绪；视觉要求：改前改后逐像素一致
- [x] 契约：`declares.brandIcons` 解析、协议 1.9 下限、`plugin.list` 投影
- [x] 应用：目录解析、`BrandIconProvider` / `BrandIcon`、转录与 `@` 菜单改走通用渲染
- [x] 删除平台品牌表（`FeishuIcon.tsx`、`AgentProductIcon.tsx`、CSS 特判、`ProviderIcon` 的 feishu 分支）
- [x] 插件：外部 Agent 声明三枚图标（团队不声明，成员卡用自带内联 SVG）；`AgentProductIcon` 与许可迁入团队插件
- [x] 用例：契约解析、目录解析、通用渲染（命中 / 暗色 / 未声明 / 外链）、平台源码无品牌词（app 与 ui 各一份）、
      穿真宿主的种子均有声明（`external-agent-surfaces-wire`）
- [ ] 对照验收：桌面端实机看转录头像与 `@` 菜单（亮 / 暗）

## 已知口子

- 平台测试夹具里仍可能有其它品牌词（见审计「平台测试」一节），不在本 change。
- 多插件声明同一种子时，平台目录构建输出一条 warn（含两个插件标识与种子），仍按目录顺序先到先得。
- 团队插件的 `AgentProductIcon` 硬编码 claude / codex / gemini 词表，等于知道外部 Agent 插件的 provider 词汇；
  团队不再声明品牌图标（成员卡用自带的内联 SVG，不走平台目录），这份词表是欠账。
- 暗色 Codex 图标保持旧 `invert(1)` 的像素一致；品牌色修正另开任务，不在本 change。
