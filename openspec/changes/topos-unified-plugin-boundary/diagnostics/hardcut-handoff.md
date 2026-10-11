# 硬切 handoff（2026-10-10）

> 接手前先读：本文件 → `design.md` §23（硬切裁决与各片落地记录，§23.1–23.25）→ `tasks.md` §10 与
> 「已知口子（§10）」→ `migration-ledger.md`。本文件只记当前状态与接手方式，裁决理由以 design 为准。

## 1. 一句话现状

旧 `toposKernel` 轨、installed 来源、协议 v1 解释层与历史 compat 链已整块删除；26 个迁移对象中
**25 个关闭**（本轮新关 Workflow、Context、Memory、Artifact、Subagent、Team、External Agent、Work），
**Desktop Pet 按用户裁决本轮延后**（唯一待迁出）。剩余工作是 D1 横切收尾与 C9。

## 2. 分支与 PR

- 全部工作在 **`feat/plugin-hardcut-integration`**（worktree
  `/Users/custw/Documents/code/topos-worktrees/feat-plugin-hardcut-integration`），叠在 PR #234 的
  `feat/unified-plugin-boundary@3f2b228a` 之上；各切片分支以 `--no-ff` 合入，提交历史完整保留。
  PR 目标分支是 `feat/unified-plugin-boundary`（不是 main），**未合并**。
- 各切片 worktree 均在 `/Users/custw/Documents/code/topos-worktrees/` 下（`feat-plugin-hardcut-*`、
  `fix-*`），已全部合入集成分支，可在 PR 合并后清理。
- 独立任务：PR #236（`fix/inspector-narrow-overlay` → main，窄窗口检视列实色表面与 inert），已推送待合并。
- `fix/plugin-team-summon-catalog-import`：修 #234 基线上 plugin-team 的 TS2307，已合入集成分支。

## 3. 本轮已完成的切片（按合入顺序）

| 片             | 内容                                                                                                                                                                                   | 关键记录                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| S0             | 三条用户裁决：无第三方插件、旧会话不兼容、暂停非内置安装                                                                                                                               | §23.1–23.5                                                |
| A1–A4          | 删旧 kernel 轨（Host/App/Core）与 installed 管线                                                                                                                                       | tasks §10.1–10.4                                          |
| B1             | 协议 v2：会话写 `sessions-v2`，旧目录不读不删；删 v1 解释层与历史 compat                                                                                                               | §23.3                                                     |
| S1             | 模型绑定密钥隔离（安全修复）                                                                                                                                                           | §14.0                                                     |
| G1–G5、dataDir | 共享原语：事件命名、座次中性、通用数据目录、工具摘要规格、`presented`、control 排空、后台 generation、插件间调用、派生会话身份、检视分区槽与 topic 桥                                  | `diagnostics/hardcut-g-shared-primitives.md`、§23.6–23.10 |
| C1/C2/C7       | Context、Memory、Workflow 关闭                                                                                                                                                         | §23.11–23.13                                              |
| C3a–C3c        | Artifact 关闭（集成层、转录文件块、资料库页 owner surface、`fileSources`、`navPlacement`）                                                                                             | §23.16、§23.19                                            |
| C4、Work 残留  | Work 迁出（U6/U7、工具卡吸收）；平台 161 处残留清零                                                                                                                                    | §23.9、§23.25                                             |
| C5             | Subagent 关闭（U11、卡级 status、吸收卡）                                                                                                                                              | §23.17                                                    |
| C6             | Team 关闭（开放召唤 G4、成员运行时槽 G7、实时卡实例、`mentionSources`）                                                                                                                | §23.18、§23.20、§23.22                                    |
| C8             | External Agent 关闭（会话归属 fail-closed、召唤取消、执行导轨 B1、owner 界面、删门面）                                                                                                 | §23.14、§23.15、§23.21、§23.23、§23.24                    |
| D1a/D1b        | 删包终验工具 `tools/verify-plugin-removal.mjs`；平台测试改合成目录与隔离门禁                                                                                                           | tasks §10.15                                              |
| 横切修复       | 插件界面握手竞态、`surface.dismiss`、surface CSP nonce 与 null 源 CORS（修复前真实 Host 下所有 surface 白屏）、26 个插件运行时依赖选择（发行目录 5 万→2 万文件）、目录生成只摘要选中包 | §12.6、`topos-sidecar-package-size/design.md`             |

**Work 已关闭**：残留清零、门禁绿、空 catalog 与 owner 用例通过；C8-7 解除 Host/CLI 对 External 的
生产依赖后，`--closure` 删包终验通过（见第 7 节），台账计数 25+1。

## 4. 剩余工作（建议顺序）

1. **D1 横切收尾**（tasks §10.15），清单以 tasks「已知口子（§10）」与 `diagnostics/hardcut-c9-d1.md` 为准，主要有：
   - `host-capabilities.ts` 启用判定迁入 plugin-runtime，`capability.*` 三条 RPC 并入 `plugin.*`，
     `CAPABILITY_BLOCKS` 退役；
   - `@topos/ui` 仍持有成员语义（`SummonCard.people.role`、`processIdentityOf({kind:'member'})` 等）；
   - 能力卡名称下显示包级标识（违反措辞规则）；
   - ~~插件 surface 内的确认气泡 Esc 认领目前由 Memory 自带 `OwnedPopconfirm`，应下沉为 ui-api 通用组件~~（已下沉为
     `@topos/ui/shared/ui/OwnedPopconfirm.js`，design §23.26）；
   - ~~surface 槽统一加载超时常量~~（已立，design §23.26）；G5 检视分区槽仍零生产贡献；
   - Tauri `topos-plugin` scheme/CSP；`scope/home.ts` 的 `pluginsDir`；`thirdParty`、`guardModelVisibleProjector`、
     `extensionEventType` 去留；插件伪造投影无告警出口；
   - ~~「仅限插件间调用」的 control 档~~（已立 `declares.peerOnlyControls`，design §23.26）；
   - 推送前独立审查（2026-10-10）留下的可选项：插件间调用授权只到「声明了依赖」粒度，未到方法级
     （`plugin-runtime/src/plugin-peer-access.ts:58-68`）；~~surface 会话表只在访问时清过期项，长跑会积累~~
     （已改为签发前清理，design §23.26）；公开队列快照原样回显所有 owner 的 `annotations`
     （`host/src/types.ts:94`，目前无经 surface 泄露的路径）；
   - acceptance `test/host/external-delegation.test.ts`「主 Agent 委派后确实启动进程…」在负载约 24 时偶发
     「请先停止任务，再审阅或合入」（用例在任务停止前取 diff，等待条件未对准前置状态），低负载单跑 6/6 通过，
     根因未修；
   - 删除已零消费者的旧式 control 类型 `@topos/core/plugin-control` 的 `ControlContribution<Context>`（旧式形状曾让
     Team 的 agent/team control 拿到 `ToposHost` 全量对象，已由 `0aeec4e4a`、`08d40d2bc`、`5e91ca07a` 封死：调用期只认
     平台契约，激活期不合格即 `PLUGIN_CONTRIBUTION_INVALID`）；
   - 收尾时对全部已关闭插件跑一轮 `--closure` 与 `--empty` 终验。
2. **C9 Desktop Pet**（用户裁决延后）：需另立 change 设计通用插件窗口能力与 signed companion；
   先做 WKWebView/WebView2 透明叠加实证。桌宠素材约占发行目录 1.1 GB。
3. **桌面端打包验收**：`tauri://` 父源是否为安全上下文未核实（surface 已改用 `getRandomValues`，
   但第三方 `@nslide/sdk-react` 仍有一处无回退的 `randomUUID`）；打包请用 `desktop-packaging` 技能。

## 5. 接手须知（踩过的坑）

- **集成验证必须包含**：`pnpm -r build` → typecheck → lint → `pnpm test:tools` →
  `pnpm --filter topos-desktop exec node scripts/prepare-bundle.mjs` → `pnpm -r test`（含 acceptance 全量与
  三道平台门禁：platform-plugin-ownership、platform-test-tree-isolation、runtime-dependency-closure）→
  `pnpm -r --no-bail test:coverage`（pre-push 会跑，各包有覆盖率阈值；本轮迁移把领域代码搬进插件包后 context、host、
  team、external-agent 曾不达标，已补测；**host 行覆盖只高出阈值 0.39 点**，改 host 时注意）→
  `@topos/app` 与 `@topos/plugin-team` 的 `test:browser`。只跑 `pnpm -r test` 会漏浏览器用例（出过一次确定性失败漏网）。
- **新 worktree 先 build 再跑 acceptance**：缺 dist 会报出十几个假失败。
- **机器负载**：同时多于 3 个代理跑 vitest 会把 load 推到 50–100，制造批量 30 秒超时；超时先单独重跑区分，
  不要据此改代码，也不要调大超时——贴线慢用例要查根因（本轮两次都是生产问题）。
- **lockfile**：仓库 `pnpm-lock.yaml` 曾被 Prettier 展开，pnpm 写回会整份重排出 8000+ 行 diff；
  改依赖时手工插入最少行，再 `pnpm install --frozen-lockfile --offline` 验证。
- **design 编号**：并行切片会撞 §23.x 与 S-APP-xx，合入时按合入顺序顺延并同步全部引用。
- **关闭判据只认证据**：四件（领域字节扫描为零、`verify-plugin-removal --closure` 通过、空 catalog、
  owner 用例）缺一不改「关闭」。本轮出现过一次代理在门禁红着时宣布关闭并漏报，复核时才发现。
- **Hook 的相对路径误判**：`cd ../..` 后 commit 会被 guard-git-branch 当成在 main 上操作；一律用绝对路径。
- **推送门禁**：push 前须独立审查并 `node tools/guard-push-review.mjs --record`；主检出目录有用户自己未提交的
  package.json/lockfile 改动，缺 `yaml` 依赖导致 husky pre-push 起不来，不要在那里 push 或 install。
- **测试里建合成 git 仓库必须剥掉 `GIT_*` 环境**：pre-push 导出的 `GIT_DIR` 指向主仓库，删包终验用例曾在钩子内
  把主仓库改成 `core.bare=true` 并写入测试身份（已由 `25b8bb0ed` 修复，复用
  `tools/affected-push-git.mjs` 的 `withoutGitRepositoryEnvironment`）。新增此类用例同样照做。
- **本机 SDK 欠账**：Rust 用例加 `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`。

## 6. Token 实耗

本会话含 58 个子代理，截至 2026-10-10 约 **39.4 亿 token**（98% 为缓存读，11744 次模型调用）。
单片实耗：删除类切片 0.1–0.4 亿，大界面迁移片 0.5–1.0 亿，集成合并每次约 0.05–0.1 亿。
按新打法的原预估是 49–80 亿；剩余 D1 预计 1–3 亿，C9 另计。

## 7. 本次推送时的验证结果

推送前在集成分支上（合入 C8-7 与 Work 残留、按审查修复后）：

- 全量（f1e1e7553，负载约 24）：build、typecheck、lint、`pnpm test:tools` 256 通过；`pnpm -r test` 16826 通过、
  1 失败（上述 external-delegation 负载偶发，低负载单跑 6/6 通过）；`@topos/app` test:browser 131 通过、2 跳过；
  `@topos/plugin-team` test:browser 4 通过。
- 审查修复后（c83013da4）：Host 1173、App 3199 通过；platform-plugin-ownership + platform-test-tree-isolation 17 通过
  （Work 标「关闭」后）；修复提交：`0aeec4e4a`（`plugin.call` 删除把 `ToposHost` 交给插件的旧式 control 分支，安全）、
  `77c730aa8`（删失效通用词豁免并要求每条豁免仍命中）、`c83013da4`（插件呈现词表用例迁入验收包，原先挡住删包终验）。
- 删包终验：`--empty` 通过；`@topos/plugin-work --closure`（连带删除 context、external-agent、memory、subagent、team、
  workflow）全部步骤通过；`@topos/plugin-external-agent --closure` 在 C8-7 分支上通过。
- 推送时的 pre-push 完整门禁结果以 PR 描述为准。
