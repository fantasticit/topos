# 任务

## 已完成

- [x] `scope/runtime-access.ts`：`runtimeCriticalReason` / `runtimeCriticalPaths` / `runtimeReadableRoots(scope, writableRoots)`
- [x] `tools/fs-scope.ts`：`Read` / `Write` / `Edit` 共用同一份 scope 解析
- [x] `tools/guard.ts`：`assertRuntimeWriteAccess`（构造期拒）+ `guardRuntimeWritePath`（逐路径复查）
- [x] `composition/tools.ts`：`ToolSuiteConfig.runtimeWritableRoots`
- [x] `node/deploy.ts` 转出判定（不走根入口）
- [x] host `boundary.ts`：破坏性命令触碰必需路径 → 审批；`scope:'runtime'` 的写不再白弹一次「工作区外写」
- [x] host `run-driver.ts` 接线：`runtimeWritableRoots: [themesRoot(host.process.home)]`
- [x] 跳闸用例：从工具表 `inputSchema` **发现**所有认 `scope:'runtime'` 的工具，逐个喂 `<home>/bin/node`，全部必须拒，且发现数 ≥ 3
- [x] `theme_list` 报出读不出来的主题（id + 具体哪一项不对）

## 已知口子

**这几条不是待办，是这条路本身的边界。写在这里是为了它们别被当成"已经解决"。**

- **`Bash` 不经过 `guardRuntimeWritePath`。** `rm -rf ~/.topos` 只受沙箱管：`workspace-write` 下内核拦得住（主题目录**刻意没有**放进 `extraWritableRoots`）；`danger-full-access` 下**没有任何硬拦**，边界表加的那条只是把它变成一次审批提示，用户点同意照样执行。
- **命令扫描是文本启发，不是屏障。** 只按空白 / `;&|` 切词并展开开头的 `~/`。明确漏掉：`cd ~/.topos && rm bin/node`（相对 token）、`H=$HOME; rm $H/.topos/bin/node`（变量间接）、`rm ~/.topos/*`（首段是 `*`）、命令替换与任何混淆。它抬高成本，不构成边界。
- **真正的 sidecar / exe 不在 `.topos` 里。** 它们在 `.app` 包内（`Resources/sidecar`、`binaries/topos-host-<triple>`）。判定范围限死在数据根之内，对它们一个字都没说——保护的是 `~/.topos/bin/node` 这个**指向它的符号链接**，不是目标本身。目标那边只有沙箱与 macOS 签名在管。
- **`runtimeCriticalReason` 是词法判定。** 工具面喂进去的已过 realpath（软链用例绿），但宿主边界表喂的是**原始命令 token**——`rm /tmp/link-to-topos-bin` 判不出来。
- **词法判定还是大小写敏感的**（review 补记）。`scope/runtime-access.ts:67` 用 `name === head` 精确比字符串，于是 `danger-full-access` 下 `rm -f ~/.topos/BIN/node` 在**边界表**这一侧判不出来（`looksDestructive` 命中但没有 hit，`looksLikeBulkDelete` 又因为没有 `-r` 不命中）→ 不弹审批直接跑，在大小写不敏感的卷上把捆绑的 Node 删掉。
  **工具面那条路不受影响**：`Read`/`Write`/`Edit` 靠第 1 层的 `containsPath`，大小写变体一律 fail-closed（review 的探针逐个验过）。
- **`homedir` 未过 realpath，而 `agentHome` 过了**（review 补记）。`composition/process.ts:196` 的 `config.homedir ?? os.homedir()` 不 realpath，而 `resolveAgentHome` realpath 了。用户主目录是软链时，边界表把 `~/.topos/bin/node` 展开出的前缀与 `agentHome` 对不上，`path.relative` 直接 `..` 开头 → 判定失效。`boundary-runtime.test.ts` 的 stub resolver 是恒等的，永远测不到这一层。
- **`RuntimeWriteAccess.agentHome` 必须已过 realpath，但这条前提没写进类型注释**（review 补记）。`agentHome` 未 realpath 时**两层同时**静默失效（构造期只做词法比较；运行期把已 realpath 的 `found.resolved` 与未 realpath 的 `access.agentHome` 放进同一个 `path.relative`）。当前接线不可达（`themesRoot(home)` 从 realpath'd home 派生），但 `containsPath` 那边同样的前提是白纸黑字写着的（`paths.ts:178-180`），这里没有。
- **沙箱档位在落盘的会话事件里一个字都没有**（review 补记，这是与 `PLUGIN_UNCONFINED` 真正不同级的地方）。危险档的两条 notice 只进帧流，`journalOf` 不写 `EventStore`，**重启后一条都不剩**；而 `RunStartedEvent` 只有 `runId` / `sessionId`，`grep 'sandboxMode|deploymentMode' src/session/ src/loop/run.ts` 零命中。
  对照：插件的启用集合是 DocStore 里的具名文档，「用户明知本机拦不住仍启用了它」这件事是**落盘的**；危险档没有任何对应物。于是「昨天那次删库是不是在无沙箱下跑的」这个问题，会话日志答不出来。要真正补上得给 `run.started` 抬一个次版本字段。
- **RPC 边界不保证「用户当场表态」**（review 补记）。界面的二次确认是**可用性控件，不是安全控件**：`session.submit` 的 RPC 直接收 `sandboxMode`，任何连上来的客户端都能直接给危险档。RPC 边界靠的是 token。`types.ts` 那段注释现在写的是「它只能是此刻这个人为这一次提交做的决定」——那句话对界面成立，对 RPC 不成立。
- **落盘后的坏主题不再复查。** 对比度门槛在两条写入路径上把关（`theme_save` 与 `desktop.skin.save`）；用户手写的、或旧版本存下的低对比度主题，`theme_apply` 照切不误。
- **没有 CI。** 以上全部门禁都是本地钩子，一个 `--no-verify` 就能绕过。
