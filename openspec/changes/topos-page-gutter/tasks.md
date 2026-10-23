# 任务

- [x] `tokens.css`：删 `--space-pane-inline`，立 `--space-page-title-block`
- [x] 智能体页 `.workbench` 的 `24px 34px 0` 改成两格 token；收掉窄档那条 `padding-inline: 16px`
- [x] 知识库放弃贴边：工具行左右归零、左栏宽从 `calc(216px + 页边距 + 16px)` 改回净宽 `232px`
      （窄档 `190px`）、左栏左内边距归零
- [x] 收掉 `SurfaceDefinition.flush` 与它在宿主那三处的消费者
- [x] 工作栏标题带的 `padding-block` 改读 `--space-page-title-block`，
      `pane-title-band.test.ts` 跟着改判 token 名字
- [x] 三份 `page-gutter` 守卫（`@topos/app` / `@topos/plugin-team` / `@topos/plugin-wiki`），
      各绑自己包的目录常量
- [x] 在真浏览器里量的那一份：`tab-body-rhythm.browser.test.ts` 加「页面四周那一圈留白」四条
- [x] 规则 `control/rules/ux-design-principles.md` §4.6

## 实测对照（Chromium，视口 1200×900，`--space-page-inline` = 48px）

| 页面     | 左右（改前）         | 左右（改后） | 上（改前） | 上（改后） | 下（改前） | 下（改后） |
| -------- | -------------------- | ------------ | ---------- | ---------- | ---------- | ---------- |
| 我的文件 | 48 / 48              | 48 / 48      | 20         | 20         | 12         | 12         |
| 知识库   | 0 / 0（页面自出 20） | 48 / 48      | 20         | 20         | 12         | 12         |
| 智能体   | 34 / 34              | 48 / 48      | 24         | 26         | 0          | 0          |

页标题左沿（距这一屏左沿）：48 / 20 / 34 → 三页均 48。
页标题上沿：26 / 26 / 24 → 三页均 26。
正文那一块的左右两沿：48 / 0 / 34 → 三页均 48。

## 已知口子

- **三份守卫合不了。** vitest 按包跑、测试 import 走 `@/` 别名，跨包读别人的目录常量
  违反包边界（CLAUDE.md），所以 app / plugin-team / plugin-wiki 各一份同形的。
- **上下两段只有「上」收进了 token。** 宿主正文容器的 `20px`（标题到内容）与 `12px`
  （下沿滚动余量）仍是字面量，本轮没动——它们三页一致、只有一处出处，不是这次的缺陷。
  真要收，应与 `--space-tab-body` 那一族一起排。
- **知识库的分隔线不再拉到窗口两侧**，这是裁决认下的代价，不是回归。
- **`@topos/plugin-automation` 没有自己的 `page-gutter` 守卫**：那一屏不自己出页边距
  （吃宿主那层），当前没有可判的东西；它哪天自己出了，要照另外两份补一份。
