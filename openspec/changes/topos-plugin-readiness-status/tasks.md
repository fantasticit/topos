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

## 2. 消费者（2.1 已在本 change 内接入；其余各自另起任务）

- [x] 2.1 `@topos/plugin-mcp`：没有任何已启用的服务器时自报（`src/readiness.ts`，`mcp.readiness`；只读配置、不起连接）。
      用例 `test/readiness.test.ts` 5 条（无服务器 / 只有停用的 / 有启用的 / 无配置存储 / 清单登记）；验收
      `test/host/mcp-readiness-wire.test.ts`：真插件下卡片 `needsConfig` 随配置出现与消失。变异「只看有没有服务器、
      不看是否启用」→ 插件红 1 条、验收红 1 条，已还原
- [ ] 2.2 联网插件：未配搜索服务密钥时自报
- [ ] 2.3 `@topos/plugin-external-agent`：缺命令行工具时自报（今天只在插件自己的页面里说）

## 已知口子

- 答得慢（> 3 秒）的插件在那一次列表里显示为无缺口；插件页没有「状态待定」这一档
- 命令行没有插件列表，不消费这个口子
