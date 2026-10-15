# 硬切 handoff（2026-10-10，2026-10-11 更新至 D1 完成、桌宠移除、交接 Codex）

> 接手前先读：本文件 → `design.md` §23（硬切裁决与各片落地记录，§23.1–23.28）→ `tasks.md` §10 与
> 「已知口子（§10）」→ `migration-ledger.md`。本文件只记当前状态与接手方式，裁决理由以 design 为准。

## 0. 立即要做的事（Codex 接手从这里开始）

集成分支本地 HEAD **`dc73b7169`**，远端 PR #237 仍停在 **`2237d536b`**。本地领先的内容：

- `f955afb68`：合入 `feat/remove-desktop-pet`（整块移除桌宠，已独立审查「可推送」并记录）。
- `dc73b7169`：`model-channels.test.tsx`「删除确认暴露实际引用影响」改为 `waitFor` 等确认框正文。
  该用例在 `f955afb68` 的 pre-push `test:coverage` 门禁里偶发失败（`expected null not to be null`），单跑 4/4 通过。
  推断根因：删除确认走命令式 `confirmOverlay`，异步挂到独立 React 根，点击返回时未必已渲染；被测代码
  （`src/features/models/ui/ModelCenter.tsx` 的 `removeChannel`）近期未被桌宠移除改动，**判断非本次引入**。
  **未完成**：高负载下连跑 ≥20 次的复现与修复后 0 失败验证（调试代理中途被停）。

按顺序：

1. 在本 worktree 用 `pnpm --filter @topos/app exec vitest run --coverage test/integration/model-channels.test.tsx`
   在负载下连跑 ≥20 次确认 0 失败（可选：在 `dc73b7169^` 上对比失败率以证根因）。
2. 对 `dc73b7169` 做独立审查 → `node tools/guard-push-review.mjs --record` → `git push`（**严禁 `--no-verify`**；
   pre-push 完整门禁约 30–60 分钟；在本 worktree push，不要在主检出 `/Users/custw/Documents/code/topos` push）。
3. push 后执行 `git -C /Users/custw/Documents/code/topos config --get core.bare` 确认仍为 `false`（历史上钩子曾把它改坏，见 §5）。
4. 更新 PR #237 描述：Desktop Pet 已移除；台账 25 关闭 + 1 已移除；`.app` 2.0 GB → 597 MB、dmg 约 1.67 GB → 308 MB；C9 取消。
5. 然后做 §4 第 1 项的可选遗留（每项独立 worktree/分支，合入集成分支）。

## 1. 一句话现状

旧 `toposKernel` 轨、installed 来源、协议 v1 解释层与历史 compat 链已整块删除；26 个迁移对象中
**25 个关闭**（本轮新关 Workflow、Context、Memory、Artifact、Subagent、Team、External Agent、Work），
**Desktop Pet 按用户裁决（2026-10-11）整块移除**（C9 取消，台账行「已移除」，design §23.28；分支
`feat/remove-desktop-pet`）。D1 横切收尾已完成，桌面端打包验收已做，其中查出的 Windows 交叉编译包 catalog 原生依赖缺陷已修复并复验（见 §4 第 3 项）。

## 2. 分支与 PR

- 全部工作在 **`feat/plugin-hardcut-integration`**（worktree
  `/Users/custw/Documents/code/topos-worktrees/feat-plugin-hardcut-integration`），叠在 PR #234 的
  `feat/unified-plugin-boundary@3f2b228a` 之上；各切片分支以 `--no-ff` 合入，提交历史完整保留。
  PR 目标分支是 `feat/unified-plugin-boundary`（不是 main），**未合并**。
- 各切片 worktree 均在 `/Users/custw/Documents/code/topos-worktrees/` 下（`feat-plugin-hardcut-*`、
  `fix-*`），已全部合入集成分支，可在 PR 合并后清理。
- 本地保留未推送：`feat/desktop-pet-plugin-window`（C9 设计稿，95ff8bf2f）与 `backup/remove-desktop-pet`，均可删除。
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

D1 横切收尾**已完成**（2026-10-11，三片 tidy / surface / capabilities 合入并经四轮增量审查（前两轮「需修改后再审」，第三轮「可推送」，第四轮确认最后两处小修），见 design §23.26、
§23.27）：`CAPABILITY_BLOCKS` 与 `host-capabilities.ts` 退役，启用判定统一为 plugin-runtime 的
`resolvePluginEnablement`，`capability.*` 并入 `plugin.*`（`plugin.set-enabled` / `plugin.set-model`）；钉死项及其
必需依赖（含传递）永远开启，环境变量与旧偏好关不掉，被依赖的卡片锁定并说明原因；能力卡不再显示包名；
`@topos/ui` 去成员语义；surface 统一 10 秒加载超时、会话表签发前清理、`declares.peerOnlyControls`、通用
`OwnedPopconfirm`；旧式 control 类型、`pluginsDir`、`thirdParty` 删除；插件伪造投影有诊断出口；控制面断开即中止
插件调用；审阅入口等待执行收尾（修复刚完成任务被误拒）。D1 之后仍开放的小项：

1. **可选遗留**：插件间调用授权只到「声明了依赖」粒度、未到方法级（`plugin-runtime/src/plugin-peer-access.ts`）；
   公开队列快照原样回显所有 owner 的 `annotations`（`host/src/types.ts`，目前无经 surface 泄露的路径）；
   `SURFACE_LOAD_TIMEOUT_MS` 从请求会话起算，Windows 冷启动加杀毒扫描时 management 类界面有误判超时余地，
   可考虑改为从 iframe load 起算握手；G5 检视分区槽仍零生产贡献；各插件 Dropdown 菜单的 Esc 行为与
   External Agent 弹出层未核实；Tauri `topos-plugin` scheme/CSP 未动；`native-binary-gate.mjs` 的 `filesUnder`
   不跟随符号链接，应补注释说明。桌宠移除审查附带的可选项：合成仓库的 `runGit` 宜加
   `GIT_CONFIG_GLOBAL=/dev/null` 或临时 HOME；新远端时 LFS 的 `rev-list` 偏慢；台账汇总计数未重新扫描。
2. ~~**C9 Desktop Pet**~~ **已取消并移除**（用户裁决 2026-10-11）：插件包、图集与五平台包残留全部删除，
   不再需要通用插件窗口能力与 signed companion。用户盘上的宠物数据与偏好保留不读。体积变化见 design §23.28。
3. **桌面端打包验收**（2026-10-11 已做，全文见 `hardcut-desktop-acceptance.md`）：macOS aarch64 `.app`/dmg
   签名与 sidecar 全部通过；包内 sidecar 下「我的文件」与记忆设置在 Chromium 与 WKWebView（`tauri://` 父源 +
   应用 CSP 的合成探针）中零 CSP / CORS 违规、样式带 nonce 生效；**`tauri://` 父源与插件 iframe 在 WKWebView 中
   实测为安全上下文**（`randomUUID` 可用），但真 `小搭.app` 进程内未测（本机有运行中的同 bundle id 实例）。
   **曾查出的缺陷已修复**（验收记录 §6）：Windows 交叉编译包的 `plugin-catalog/` 混入 darwin-arm64 原生模块——根因是
   catalog 铺设不按目标三元组裁决可选原生依赖；现在三元组一路传到依赖铺设，目标变体缺装当场报错，
   `buildSidecar` 末尾加了按文件头核格式与架构的原生二进制门禁。catalog 也改为只收 `package.json#files`。
   复验：Windows 免安装包零 Mach-O，sharp / koffi 均为 win32-x64；dmg 1,682,240,008 → 1,672,625,607 字节，
   封存文件 31,601 → 28,073。NSIS 安装器因本机无 `makensis` 未产出，Windows 真机运行未验证。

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
按新打法的原预估是 49–80 亿；D1 已完成；C9 已取消（改为整块删除）。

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

D1 合入后（2026-10-11，集成分支 6abfdecab 起至推送 HEAD）：`external-delegation` 偶发根因已修（`815ab9dd5`：终态先落盘、
执行后摘除，审阅入口等待收尾）；D1 三片合入后完整验证 0 失败——`pnpm -r test` 16983 通过、`pnpm -r test:coverage` 0 失败、
acceptance 860 条、`@topos/app` 与 `@topos/plugin-team` test:browser 全过；删包终验 `--empty` 与 work（连带 7 包）、
artifact、external-agent、memory 各自 `--closure` 全部通过。其后的增量（钉死项回退与依赖强制开启、`plugin.set-enabled`
参数校验、装载期拒绝坏模型槽与重复能力键、`requiredBy` 锁定、CLI 全清单级联、非宿主错误走兜底句）各自补测与变异，
经四轮增量审查：前两轮「需修改后再审」，第三轮「可推送」，第四轮确认最后两处小修。

桌宠移除合入后（`f955afb68`）：首次 push 在 `test:coverage` 被 `model-channels` 偶发失败挡下，其余门禁步骤已过；
修复见 §0，**尚未重新推送**。
