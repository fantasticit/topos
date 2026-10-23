# 任务

> **前置**：`@topos/cli` 的 `commands/runtime.ts` 有效行数已约 493，硬顶 500 且该包没有
> `max-lines` 豁免。**装配之前先按关注点把它拆开**（保留原文件为 re-export 入口），
> 否则 5.3 与 6.1 第一次改就红，而规则禁止新增豁免。

## 0. 前置拆分

- [x] 0.1 拆 `topos-cli/src/commands/runtime.ts`，原文件退化为 re-export 入口

## 1. 包与骨架

- [x] 1.1 新建 `packages/topos-plugin-wiki`（`types.ts` / `store.ts` / `tools.ts` /
      `prompts/` / `index.ts`）
- [x] 1.2 命名空间常量 `topos.wiki`（配置口袋的键与事件前缀共用同一个串）
- [x] 1.3 提示词节：**定死 order 号**（插件区间 `[50, 89]`，仓内已占
      50/51/52/56/60/62/64/66/68/70），来源标识为包名
- [x] 1.4 导出 `wikiPromptFlags({ extensions })`；`run-wiring.ts` 与 `runtime.ts` 各展开
      一次。**漏了它**：带 `when` 会 `UNKNOWN_FLAG` 打死整次装配，不带 `when` 则无条件
      注入且关不掉
- [x] 1.5 `test/prompts.test.ts` 按既有形态（参照 `plugin-work/test/prompts.test.ts`）
      断言这一节排在安全约束节之后

## 2. 三层与"只增不改"

- [x] 2.1 `wiki_init`：建 `raw/` `gen/` + 缺省 `SCHEMA.md` + 空 `index.md` / `log.md`；**幂等**
- [x] 2.2 缺省 `SCHEMA.md` 过**两套**判据：领域词（与那四份同源的 `DOMAIN_WORDS`）
      **以及** `FOREIGN_MARKS` 五条（别家产品名 / 环境变量 / 家目录 / 配置文件名 / 冒领作者）
      ——它是会落进用户工作区的产出物
- [x] 2.3 `wiki_ingest`：目标已存在即拒，撞名改用带序号的新名并在返回里说清
- [x] 2.4 **变异检验**：把"已存在即拒"那一判去掉 → 至少一条用例红
- [x] 2.5 提示词节里写清 `raw/` 不可改，**并如实说明这条靠纪律不靠强制**
      （通用文件工具与 `Bash` 都绕得过，见 design §2）

## 3. 整理与账本

- [x] 3.1 `wiki_organize`：**返回待整理清单 + index/log 状态摘要**，不自己整理
      （工具拿不到模型，design §4）
- [x] 3.2 `log.md` 条目格式固定为 `## [YYYY-MM-DD] <操作> | <标题>`，
      有一条用例断言 `grep "^## \["` 取得出最近几条
- [x] 3.3 `wiki_status`：源数、页数、未整理清单
- [x] 3.4 提示词节写清"每次 ingest 之后更新 index 与 log"是**纪律**；
      文档与工具描述里**不得声称"必被更新"**

## 4. 提示词节

- [x] 4.1 机制那一半（三层布局、raw 不可改、更新 index/log、回答必须给页面路径）
- [x] 4.2 "动 wiki 之前先读 `SCHEMA.md`"
- [x] 4.3 查询走法：先读 `index.md` → 钻页面 → 沿互链游走；**不提供查询工具**

## 5. 装配

- [x] 5.1 `CAPABILITY_BLOCKS` 加第十二格（`requires` 为空）
- [x] 5.2 **`topos-app/src/capability-commands.ts` 的 `LABELS` 同加一格「知识库」**
      ——不加则界面上显示裸英文 `wiki`（兜底是 `LABELS[id] ?? id`）
- [x] 5.3 桌面宿主 `run-wiring.ts` 装一次；命令行 `runtime.ts` 装一次（含 1.4 的标志）
- [x] 5.4 组合根经 `extensions['topos.wiki']` 告知图像理解那一块开没开（design §8）
- [x] 5.5 `SIDECAR_PACKAGES`（在 `topos-desktop/scripts/build-sidecar.mjs`）与两个宿主的
      `package.json` 依赖、依赖审计用例

## 6. `/wiki`

- [x] 6.1 ~~命令行先内置一条 `/wiki`~~ —— **没走这条临时路径**：open-surface 已落地，
      直接做成正式贡献（见 6.2），不造第二个来源。**注意**：`SlashOutcome` 是 `'handled' | 'exit'` 闭集，
      且 `loop.ts` 拿到 command 就无条件 `continue`——要么等 open-surface 的
      `resolveInput` 展开成 `plain`，要么本轮不做命令。**优先等，别造第二条临时路径**
- [x] 6.2 由本插件贡献命令，两个宿主都拿得到。**不是 `addSlashCommand`**——那是三方
      `.mjs` 插件在 `activate` 里说话的入口，仓内编译期能力块不走它。接的是它下游
      一层：交出同形状的 `PluginCommandSource`，并排进**同一次撞名裁决**
      ~~open-surface 落地后改由本插件 `addSlashCommand` 贡献~~，桌面端同时拿到；
      **6.1 那条要删掉**，否则同一条命令有两个来源
- [x] 6.3 桌面端注意：`/wiki …` 在 app 里今天会被 `skillCapsuleOf` 渲染成一枚名叫
      `wiki` 的技能芯片，接线时按 open-surface design §3 的历史渲染规则处理

## 7. 领域无关跳闸

> 原先写的"进现有的领域无关审计用例"**物理上做不到**：四份用例各自硬绑在**本包**的
> 目录常量上（core 的 `BUILTIN_PROMPTS_DIR` / `BUILTIN_ASSETS_DIR`、plugin-skill 的
> `BUILTIN_SKILLS_DIR`、cli 的 `srcRoot`），没有任何一份是跨包扫描的形态，
> 而 vitest 按包跑、测试 import 用 `@/` 别名，跨包读别人的目录常量本身违反包边界。
> 本仓每次给一个包加内置资产**都是新立一份用例**——第五个面就是这么来的
> （`plugin-skill/test/builtin-skills.test.ts` 文件头写着它从 core 那份逐条搬来）。

- [x] 7.1 在 `packages/topos-plugin-wiki/test/` 新建一份审计用例，`DOMAIN_WORDS` 与那四份同源
- [x] 7.2 改 CLAUDE.md：「四个面、五份用例」→「五个面、六份用例」，并列出本包
- [x] 7.3 根 `README.md` 同段范围描述同步（该段刚因被自己证伪修过一次）

## 8. 措辞

- [x] 8.1 本轮新增的用户可见字串按 `control/rules/user-facing-copy.md` 逐条过一遍
- [x] 8.2 图片降级那句改成说得出下一步的写法，例如「图像理解能力未启用，该图片已存入
      知识库，内容尚未读取」——原稿「这一块没开，图没有被读」指代不明且口语

## 已知口子

- **`raw/` 只增不改挡不住 `Bash`**，也挡不住通用 `fs-write` / `fs-edit`。这条是纪律不是
  强制（design §2 已把它从立包理由上撤下）。
- **整理没有机器保证**（design §4）。`gen/` 与 `raw/` 的一致性只有人读得出来，
  `log.md` 是唯一的人工复核入口。这是本提案对 memory 理由④的明确认账（design §9）。
- **`raw/` 没有回收路径**：只增不改不删 + 撞名改序号，用户误存一份错的源，唯一补救是
  自己去文件系统删，而提示词节告诉模型 raw 不可删、模型不会帮他。memory 那边明写了
  "与用户手工删是等价路径"，这里没有对应的一句。
- **多工作区各有各的 wiki**，因为它长在沙箱根下。跨工作区的知识库这一版不存在。
