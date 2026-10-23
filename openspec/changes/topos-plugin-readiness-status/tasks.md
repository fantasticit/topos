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
      **裁决（独立评审）**：一个都没添加是缺省常态，答就绪、不提示（`control/rules/ux-design-principles.md`「缺省态不摆标记」），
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
- [x] 2.3 `@topos/plugin-external-agent`：缺命令行工具时自报（`src/readiness.ts`，`external-agent.readiness`）。
      **判据复用**：「没找到程序」只由 `checkExternalProfile`（`src/check.ts`）做出并落盘在配置 `checks` 里，配置页那一格
      「未找到程序」读的就是它；就绪答复只读这份落盘结论，**不起子进程、不另写判据**（一次完整检查要起子进程并握手，
      远超平台的 3 秒；读配置是毫秒级）。
      **裁决（什么算「差一件事」）**：存在已启用的档案，且**每一个**已启用档案上一次检查都是「未找到程序」才提示。理由：
      ① 只装一种命令行工具是常态（缺省配置启用三个档案），其余没装是用户的选择——「有一个没装就提示」会让几乎所有人的
      卡片常驻标记，违反「缺省态不摆标记」；② 从未检查过的档案算「不知道」不算缺，程序不替用户断言"没装"，因此缺省配置、
      从未检查时不提示；③ 一个已启用的档案都没有不提示——那是用户在配置页亲手停用的，不是本机缺程序；④ 只认
      「未找到程序」，版本不兼容、未登录仍只在配置页说（不在 2.3 范围）。文案三段式，指向「配置」→ 运行时卡片左下角
      「…」菜单的「安装与登录」与其右侧的刷新按钮（已核对 `ExternalAgentCenter.tsx` 的卡片底栏布局）；沿用卡片既有的「已启用，但……」一行，不构成新的界面形态，不出初稿（同 2.1）。
      用例：`test/readiness.test.ts` 8 条（缺省未检查 → 就绪 / 全部没找到 → 差一件事 / 停用档案不参与 / 有一个找到 → 就绪 /
      有未检查 → 就绪 / 零启用 → 就绪 / 无配置存储抛出 / 清单登记）；`package-manifest.test.ts`、`plugin-entry.test.ts` 与验收
      `external-agent-control-wire.test.ts` 的控制方法清单各 +1；验收 `test/host/external-agent-readiness-wire.test.ts`：缺省无提示 →
      全部记为没找到有提示 → 经 `plugin.call external-agent.upsert` 改一个档案的程序路径（结论作废）后消失。
      **变异**（均逐字节还原）：`every` → `some`（有一个没找到即提示）→ 插件红 2 条、验收红 1 条；未检查按没找到算 →
      插件红 2 条、验收红 1 条；去掉「至少一个已启用」→ 插件红 1 条；不按启用过滤 → 插件红 2 条；不注册该 control（Wire）→
      `plugin-entry` 红 1 条、验收红 1 条
      **独立评审修订**：① 文案原句「完成安装，或修改路径后重新检查」把「重新检查」只挂在改路径一支上；而结论是落盘观测、
      不会自己更新（`not-installed` 的档案在 `@` 候选里禁选，也走不到「执行成功即翻成可用」），装好的用户会一直看到标记。
      改为「上一次检查时……；按「安装与登录」的说明完成安装（或修改程序路径），然后点击刷新按钮重新检查」。
      ② 配置页既有「尚未检查」那句把刷新按钮说成在卡片右下角，实际在左下角（底栏 `.saveFeedback` 占满中间、「保存」在右端），
      一并改正，免得两处说出两种方位

## 已知口子

- 答得慢（> 3 秒）的插件在那一次列表里显示为无缺口；插件页没有「状态待定」这一档
- 命令行没有插件列表，不消费这个口子
