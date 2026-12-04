## 支持范围

确认：用户，2026-12-04

### 支持

- 本机 CLI 来源。结论：仍用本机已装的 Claude Code、Codex；统一查找口径覆盖 PATH、`~/.local/bin`、npm/pnpm、nvm/volta/fnm/bun、Homebrew、原生安装器，按启动入口记录。来源：用户选择。
- 按启动入口授权。结论：清单可声明入口绑定，应用升级与 CLI 自动更新不使授权失效；清单声明的权限扩大时仍需重新授权；保留撤销。来源：用户选择。
- 授权弹窗文字。结论：引导句「请核对程序路径。」；底部说明「授权按程序路径记录，程序或应用更新后仍然有效。」；去掉 SHA-256 那一行。来源：用户选择。
- Codex 配置隔离。结论：私有 CODEX_HOME，仅符号链接 `~/.codex/auth.json`（及写锁）；用户全局 MCP、AGENTS.md、config 不再混入。来源：用户选择。
- 失效死路修复。结论：程序换位置判需要重新授权、找不到判未安装，不再归为检查失败。来源：用户选择。

### 不处理

- 自管下载固定版本的 CLI。结论：不做。来源：用户选择。
- 用户级技能 `~/.agents/skills`。结论：保留，照常加载。来源：用户选择。
- Claude Code 隔离。结论：本轮不动。来源：用户选择。
- 入口文件属主与权限位校验。结论：不加，残余风险写入 change。来源：用户选择。
- 一轮执行不经授权账本的现状。结论：记为已知口子，另开一轮。来源：默认假定。
- 界面改造（入口挪进模型、登录按钮、失败原因展示）与预热、额度、续跑。结论：后续切片，先出 UX 初稿与文字待批。来源：用户选择。

### 可接受的异常

- 用钥匙串保存 Codex 登录、没有登录文件的用户。结论：暂不隔离，继续用 `~/.codex`；登录按钮上线后去掉回退。来源：用户选择。
- Windows。结论：不隔离 Codex 配置。来源：默认假定。
- 隔离后的旧 Codex 任务。结论：无法恢复原会话时自动新开并带上上下文。来源：默认假定。

### 兼容范围

- 插件契约协议。结论：次版本增量扩展（入口绑定声明），授权账本格式不变，降级只要求重新授权。来源：常设边界。
- 平台。结论：macOS 先行，平台代码不出现插件专有知识。来源：常设边界。

### 人工兜底

- 真机截图。结论：授权弹窗改动按 PR 报告门禁附真机证据。来源：常设边界。

## 裁决编号

下文与 tasks.md 引用的编号，均为用户 2026-12-04 在方案评审中拍板的结论（与上面「支持范围」同源）：

| 编号 | 问题                                                                    | 裁决                                                              |
| ---- | ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| D1   | 按入口授权后，是否额外校验入口文件的属主与权限位                        | 不加。挡不住同用户写入，只会给人虚假的安全感；残余风险写进 change |
| D3   | 用钥匙串保存 Codex 登录（全局目录没有登录文件）的用户怎么办             | 暂不隔离，继续用全局目录；登录按钮（切片 B）上线后去掉这个回退    |
| D4   | `$HOME/.agents/skills` 不在 `CODEX_HOME` 下，私有目录挡不住，要不要处理 | 保留，照常加载；不改 `HOME`，也不停用用户级技能                   |
| D6   | Claude Code 是否同样做配置隔离                                          | 本轮不动                                                          |

## 切片划分

| 片  | 内容                                                                   | 界面                             |
| --- | ---------------------------------------------------------------------- | -------------------------------- |
| A1  | 统一程序查找与 PATH 兜底、失效死路分类、Codex 私有 CODEX_HOME          | 不改                             |
| A2  | 按启动入口授权（清单逐程序声明入口绑定），授权弹窗三句文字（已获批准） | 改平台授权弹窗，需真机亮/暗/窄图 |
| B   | 设置入口挪进「模型」、应用代跑登录、撤销授权入口、失败原因展示         | 先出 UX 初稿，新文字逐条批准     |
| C   | 模型与权限按引擎记住、输入预热、额度显示、用量上限续跑                 | 逐项另批                         |

## A1 实现记录

### 统一程序查找（平台，中性）

- `@topos/plugin-node-api/node` 新增 `user-command-locations.ts`：`locateUserCommand(command, env, { extraDirectories })` 先按 `PATH` 原有次序，再查 `~/.local/bin`、`npm_config_prefix`、`PNPM_HOME`、`NVM_SYMLINK`、`VOLTA_HOME`、`BUN_INSTALL`、`~/.volta/bin`、`~/.bun/bin`、`~/.nvm/versions/node/*/bin`（版本号从高到低）、fnm、`HOMEBREW_PREFIX`、`/opt/homebrew/bin`、`/usr/local/bin`（Windows 为对应目录），最后才是调用方追加的专有目录。命中返回入口本身，符号链接不解开。`launcherEnvironment(entry, env)` 在入口目录不在 `PATH` 上时把它前置。
- 宿主授权预览（`topos-host/src/process-grant-rpc.ts`）按命令名查找改用同一函数。A1 不改授权语义：授权仍记 `realpath` 后的程序文件与摘要（按入口记录是 A2）。
- 宿主进程入口把 shell `PATH` 回填的收场时刻交给宿主（`host-environment-settled.ts`，经 `startDaemon` → `createDesktopHost` 登记），授权预览查找前先等它；回填自带 15 秒上限，失败也收场。
- 插件侧 `cli-paths.ts` 只剩 Codex 专有目录（`CODEX_INSTALL_DIR`、Windows `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`、ChatGPT.app 内三处），通用目录全部交给平台；插件自带的进程监督器启动前调用 `launcherEnvironment`。
- 次序变化：`CODEX_INSTALL_DIR` 从「最先」挪到「通用落点之后」。Codex 独立安装器缺省装到 `~/.local/bin`（已在通用落点），只有显式改了安装目录且通用落点另有一份旧 Codex 时，选中的会与改动前不同。

### 失效死路（插件）

- `executable-resolution-failed`（授权记下的程序文件已解析不到，典型是旧版本目录被清理）：`check.ts` 用与执行同一口径重新查找，找不到判 `not-installed / program-missing`，找到判 `permission-required / program-changed`（沿用已有的「本机 X 已更新，程序授权已失效；请重新授权后继续。」）。
- `grant-missing-or-stale` 归入 `grant-missing`。此前只认 `grant-missing-or-revoked`，`-stale` 落进了「检查失败」。
- 两种结论在设置页与恢复行都有既有动作（重新检测 / 重新授权 / 授权运行），没有新增文字。

### Codex 私有 CODEX_HOME（插件 + 平台中性口子）

- 目录：`layout.user(uid).dataDir('local-engines')/codex-home`（`data-dirs.ts` 的 `codexHomeOf`），权限 0700。内容只有三样：`auth.json` 与 `auth.lock` 两个指向全局目录（宿主环境显式设了 `CODEX_HOME` 时以它为准，否则 `$HOME/.codex`）的符号链接，以及不存在时才写的一行 `config.toml`：`cli_auth_credentials_store = "file"`。不复制 AGENTS.md、skills、rules、plugins、MCP。链接指错会原子地改回；私有目录里已是普通的 `auth.json` 时不覆盖。
- 依据（对照 `openai/codex` tag `rust-v0.171.0`，提交 `295eca9`）：`login/src/auth/storage_file.rs` 的 `resolve_auth_file` 沿符号链接找到目标，在目标目录写临时文件再 `rename`，`check_replaceable` 遇到 `nlink > 1` 的普通文件直接报错——所以必须是符号链接、写回落在全局文件上；`storage.rs` 的 `lock_for_write` 以 `OpenOptions::read/write/create(true)/truncate(false)` 打开 `CODEX_HOME/auth.lock` 再 `file.lock()`，打开会跟随链接，两边锁的是同一个文件。`delete`（登出）只删私有目录里的链接本身。钥匙串模式的键由 `CODEX_HOME` 规范路径算出，换目录即读不到，因此全局目录没有 `auth.json` 时不隔离（裁决 D3）。
- 接线：用户运行时里常驻进程、单轮执行、额度探测、常驻进程上的列模型都经同一个监督口起 Codex，`withCodexHome` 在这一处按命令名给 Codex 带上私有目录并盖过宿主环境里的同名变量；检查与一次性列模型经平台授权启动，走新增的 `PluginProcessLaunch.literalEnv`。
- 平台口子：`literalEnv` 的键填进授权意图的 `env.literalKeys`，由已有的清单、部署上限、授权三层 `subset` 判定，值只在判定通过后合进子进程环境。契约里 `env.literalKeys` 早已存在，不升协议。本插件清单与 `distribution/topos-plugin-bundles.json` 里 Codex 检查请求的 `literalKeys` 改为 `["CODEX_HOME"]`。
- 用户级技能 `~/.agents/skills` 不在 `CODEX_HOME` 下，照常加载（裁决 D4）。Claude 不动（裁决 D6）。

### A1 评审后续（随 A2 一并修）

- 授权失效后的重新查找（`check.ts`）改用 `locateGrantableProgram`：宿主完整环境（不是检查进程只继承的
  六个键）、平台统一落点、不加本插件专有目录，再按界面申请授权的退路（`grantCommandsOf`，与
  `surface/data/port.ts` 共用）逐个试。与「授权运行」后宿主预览同一组输入，判「需要重新授权」时预览
  一定找得到，判「未安装」时预览也找不到。
- 平台查找的系统级固定目录（Homebrew 两处）可经 `systemDirectories` 换掉；「找不到 claude」两条用例
  改用空目录，不再依赖开发机。`userCommandDirectories` 不再导出。
- 「这个命令是不是 Codex」只在 `codex-program.ts` 的 `programNameOf` / `isCodexCommand` 判一次，
  私有配置目录、专有安装目录与检查请求的程序标识共用。

## A2 实现记录

- 平台机制（中性）记在 `openspec/changes/topos-process-entry-binding/`：system 程序可声明
  `binding: "entry"`（协议 1.18），解析、授权判定、账本、策略、宿主预览与撤销、授权弹窗按它分支。
- 本插件清单协议 1.14 → 1.18，检查请求的 Claude、Codex 两个程序声明 `binding: "entry"`；
  `distribution/topos-plugin-bundles.json` 的部署上限同步声明（验收层逐项比对清单与上限）。
- 经平台授权启动的检查进程：入口绑定下已授权继承 `PATH` 时，平台把入口目录前置，A1 记的
  「检查进程不前置入口目录」口子随之关闭。
- 授权弹窗三句文字按用户批准原文落地，见 `topos-process-entry-binding/design.md`「界面」。

## 已知口子

- **一轮执行不经授权账本。** 走平台授权（摘要核对）的只有检查与一次性列模型；常驻 app-server、Claude SDK 子进程、常驻进程上的列模型与额度用插件自带的进程监督器按命令名查找后直接启动。授权实际起的作用是「没授权就列不出模型」。这与 `meyli-session-engines` 里「子进程全部通过 supervisor 及摘要授权」的说法不一致，本轮不补，另开一轮。
- **入口文件属主与权限位不校验（裁决 D1）。** A2 按入口授权后，被同用户（包括沙箱里能写 `~/.local/bin`、nvm 目录的受限命令）改写过的入口，会在沙箱外被执行；属主与权限位检查挡不住同用户写入，不加。用户自己的终端一直面临同样的风险。
- **A1 每次应用升级仍要重新授权一次。** 清单变化改变包摘要，授权按包摘要记录；本片又给 Codex 检查请求加了 `literalKeys`，升级后首次检查落在「需要程序授权」，一键可恢复。A2 已解决（入口绑定不看包摘要）；从 A1 的内容绑定授权升到 A2 时，账本格式不变、权限未变，**旧授权会被当作入口绑定继续放行**：它记的是用户当时批准的、解开后的版本文件路径，此后不再核对内容摘要，直到该版本文件被自动更新删掉，才落到「需要程序授权」重新授权一次（改记入口路径），之后不再提示。这与 D1「入口被同用户改写」是同一类残余风险，认的路径正是用户批准过的那一份。（A2 评审后续订正：此前写「升级后立即要求重新授权」与实现不符。）
- **多个 nvm 版本时的兜底选择。** `PATH` 回填失败、又装了多个版本时，固定落点取版本号最高的那一份，未必等于用户 shell 里 `nvm default` 的那个；授权预览会展示路径供核对。
- **平台执行侧解析器仍只查 `PATH`。** 非 `userSelected` 的 system 程序在执行时由 `process-executable-resolver.ts` 只按 `PATH` 查找，与授权预览的统一口径不一致（改动前预览也多查了 `~/.local/bin` 与 Homebrew，属既有差异）。本插件两款程序都是 `userSelected`，按授权路径解析，不受影响。
- **经平台授权启动的检查进程不前置入口目录。** A2 已关闭：入口绑定下平台策略在已授权继承 `PATH` 时前置入口目录。
- **私有目录里本地登录出来的普通 `auth.json` 不覆盖，也不记日志。** 插件在这一层没有日志口；B 的登录口径确定后再处理。
- **Codex 独立安装器的自更新。** 独立安装的 Codex 把版本放在 `$CODEX_HOME/packages/standalone`；在私有目录下启动时它的更新检查会不会往私有目录装一份，未核实。
- **存量会话。** 旧 Codex 任务的 rollout 在 `~/.codex/sessions`，换目录后 `thread/resume` 失败，依赖已有的 continuity-fallback 新开并带上上下文；未做真机确认，不迁移旧 rollout。
- **首次列模型可能需要联网。** 私有目录初次没有 `models_cache.json`，而检查请求声明 `network:false`（该声明目前不在系统层强制）。待真机确认首次检查能列出模型。
- **Windows 不隔离、未验证。** 建符号链接需开发者模式或管理员权限，硬链接会被 Codex 拒绝，直接沿用全局目录。统一查找的 Windows 分支照搬原插件逻辑，未在 Windows 上运行。
- **A2 协议号。** 远端 `feat/browser-hardening`、`feat/browser-p3`、`feat/engine-tool-bridge` 已占用 1.16（`browser-p3` 还有 1.17），A2 取 1.18；与浏览器自动化分支协调，后合者顺延。
- **授权失效后的重新查找不含 Codex 专有安装目录。** 为与宿主预览同口径，重新查找不加 `CODEX_INSTALL_DIR` 等专有目录（ChatGPT 随包的那一份经申请授权的退路覆盖）。Codex 只装在 `CODEX_INSTALL_DIR` 且不在任何通用落点时，检查判「未安装」，与「授权运行」时预览找不到一致，但执行侧其实找得到。
