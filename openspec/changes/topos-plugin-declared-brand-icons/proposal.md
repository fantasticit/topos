## Why

平台里还留着按具体连接器、外部 Agent 产品写的品牌图标分支：应用的 `ProviderIcon` 认 `'feishu'` 并带着
`FeishuIcon.tsx`，界面库的 `AgentProductIcon` 内置 claude / codex / gemini 三套品牌 SVG 与判据，
转录与 `@` 菜单按它取图，样式里还有 `[data-provider='codex']` 的反相特判。平台因此知道了插件的产品词。

用户裁决（2026-10-17）：品牌图标改为**插件在清单声明，平台通用渲染**。

## What Changes

- 契约（协议只加不改，抬次版本到 1.9）：清单 `declares.brandIcons: [{ id, src, darkSrc? }]`。`id` 是插件在
  `speech.speaker.product`、`@` 候选 `product` 里发出的不透明种子；`src` / `darkSrc` 只认内嵌 data URI（png / webp / svg），
  单枚不超过 16 KB，不认外链。
- 宿主目录行（`plugin.list`）带上 `brandIcons`；应用把全部目录行的声明合成一张「种子 → 图」表，经
  `BrandIconProvider` 下发；平台组件 `BrandIcon` 按种子取图，亮暗两档随主题切换，**没有声明就画调用方给的通用占位**。
- 删除平台里的品牌表：`FeishuIcon.tsx`、`ProviderIcon` 的 feishu 分支（该分支没有调用方传 `provider`，本就是死分支）、
  `topos-ui` 的 `AgentProductIcon.tsx`、两处 CSS 的 `[data-provider='codex']` 特判。
- 插件侧：外部 Agent 与团队插件在自己的清单里声明 claude / codex / gemini 三枚图标（codex 带暗色档）；团队插件自己的界面
  继续画品牌脸，`AgentProductIcon` 随资源迁入团队插件，许可文件随迁入 `licenses/`。
- 连接器（飞书等）无需另行声明：它们的会话头像本来就走 `presentation.icon`（内嵌 data URI），平台通用渲染。

## Impact

- 协议：`toposPlugin.protocol` 的次版本 1.8 → 1.9（仅声明了 `brandIcons` 的两个插件抬高）。
- 视觉：亮暗两档与改前逐像素一致（见 `assets/brand-icons-before-after.png`）。
