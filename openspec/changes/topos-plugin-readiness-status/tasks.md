# 任务

## 1. 口子本身

- [x] 1.1 `@topos/plugin-contract`：`declares.readiness` 解析（方法须已声明、不得 peer-only、未知字段拒收）+
      `PluginReadiness` 与 `pluginReadinessOf` 解码（`test/readiness-declaration.test.ts`，12 条）
- [x] 1.2 `@topos/host`：`plugin.list` 对启用中且登记了的插件问一次、3 秒有界、并进 `needsConfig`
      （`test/plugin-readiness.test.ts` 6 条 + `plugin-enablement-row.test.ts` 合并顺序 1 条）
- [x] 1.3 变异：`listPluginRows` 不把自报那句并进 `needsConfig` → host 红 1 条（合成插件）、验收红 2 条
      （文档渲染真插件），已逐字节还原
- [x] 1.4 第一个消费者：`@topos/plugin-document-render`（`document-render.readiness`，见 `topos-office-render`
      「平台侧重做」）；验收 `test/host/document-render-wire.test.ts` / `document-render-settings-wire.test.ts`

- [x] 1.5 独立评审修订：宿主按插件去重在途询问（`plugin-readiness.test.ts` +2 条；变异「不去重」→ 红 1 条）；
      答复先去两端空白再量长度（`readiness-declaration.test.ts` +1 条；变异「量原文长度」→ 红 1 条）。均已还原

## 2. 消费者（2.1 已在本 change 内接入；其余各自另起任务）

- [x] 2.1 `@topos/plugin-mcp`：添加过服务器但全部停用时自报（`src/readiness.ts`，`mcp.readiness`；只读配置、不起连接）。
      **裁决（独立评审）**：一个都没添加是缺省常态，答就绪、不提示（`rules/ux-design-principles.md`「缺省态不摆标记」），
      因此不构成新的界面形态，不出初稿。用例 `test/readiness.test.ts` 5 条（无服务器 → 就绪 / 全部停用 → 差一件事 /
      有启用的 → 就绪 / 无配置存储 / 清单登记）；验收 `test/host/mcp-readiness-wire.test.ts`：无服务器无提示 → 全部停用有 →
      启用一个消失 → 停用后再出现。变异：「只看有没有已启用的」（零服务器也提示）→ 插件红 1 条、验收红 1 条，已还原
- [x] 2.2 联网插件（`@topos/plugin-web`，`web.readiness`）：「网页搜索」指派了档案、但推不出搜索服务
      （渠道不是 DeepSeek 且无经确认的 https 端点覆盖，或搜索设置无效）时自报；未指派时不自报（平台按
      模型槽已说）。判据与装不装 `web_search` 共用 `searchServiceOf`。只读配置、不发请求。用例
      `topos-plugin-web/test/readiness.test.ts` 7 条，验收 `test/host/web-readiness-wire.test.ts`；变异结果见
      `topos-prompt-hygiene-and-web-access/tasks.md` 5.14
      → 之后改读配置页「搜索服务」十档枚举（新增「凭据缺失」「端点待确认」两句，下一步改指卡片上的「配置」），
      见 `topos-web-config-ui/tasks.md` §2
- [ ] 2.3 `@topos/plugin-external-agent`：缺命令行工具时自报（今天只在插件自己的页面里说）

## 已知口子

- 答得慢（> 3 秒）的插件在那一次列表里显示为无缺口；插件页没有「状态待定」这一档
- 命令行没有插件列表，不消费这个口子
