# R26h：终端授权导致后台服务崩溃的诊断

日期：2026-11-30。只诊断，未修改产品代码、依赖或产物，未重启共享实例，未提交或推送。

## 结论与证据等级

这是三个叠加的问题，不能只修其中一个便宣布解决：

1. **直接触发条件已实验确认：macOS `spawn-helper` 缺少执行权限。** 工作区依赖及四份桌面铺设目录中的 helper 均为 `0644`，直接 `os.posix_spawn` 返回 `EACCES(13)`。单独使用同一份 `node-pty` 时收到可捕获的 `posix_spawnp failed.`；只在 `/tmp` 副本将 helper 改为 `0755` 后，同一 shell 能创建、回显并正常退出。
2. **整进程崩溃机制已实验确认：Koffi 与 node-pty 导出同名、不同异常语义的弱模板符号。** 先加载 Koffi，再创建失败的 PTY，独立 Node 子进程稳定 `SIGABRT`；PTY 先加载时同样失败可捕获。崩溃报告的 UUID、回调地址与本机二进制吻合，排除了只凭符号名字猜测的情况。JS 的 `try/catch` 无法拦截已经进入 `std::terminate` 的异常。
3. **崩溃后约 30 秒恢复延迟高度指向存储维护锁租约，不是 catalog 校验耗时 29.8 秒。** `startup.catalog` 是累计时间点，打在目录校验模式选择之后、实际插件发现之前。延迟在 `startup.lock` 与它之间；这里有 `historyMaintenance.recover()`，需取得 `stale: 30_000` 的跨进程锁。临时目录构造年龄为 1 秒的残留锁，实测 recover 等待 **29021.72ms**。原实例的事故锁已回收，缺少当时 mtime，故不声称逐现场证明了锁身份。

## 本次边界确认

已在会话复述并运行 `sumi boundary confirm /tmp/r26h-boundary.md`（回执：已确认）。以下为本 slice 的边界记录，不扩展 change 其他 slice 的范围。

### 支持

- 调查真实授权入口、PTY 输入、原生加载及链接、进程隔离、启动超时；交付本诊断和复现、修复验证建议。来源：用户选择。

### 不处理

- 不修改产品代码，不重新打包，不重启共享 dev 实例，不提交或推送。来源：用户选择。

### 可接受的异常

- 不能重建的现场数据明确列为待证；提供由指挥在沙箱外运行的独立脚本。来源：用户选择。

### 兼容范围

- 当前 macOS arm64 dev 实例；保留现有作用域和插件公开契约，平台保持领域无关。来源：用户选择、常设边界。

### 人工兜底

- 指挥用临时目录独立复现；后续修复另立实现任务。来源：用户选择。

## 取证范围与定位基准

- 源码 HEAD：`4397db017b8852aeaf43c9d4776977eb394461aa`；工作区已有大量其他 slice 的暂存改动，本次没有触碰它们。结论同时检查了 dev 产物，不能把 HEAD 当作产物构建提交号。
- 事故目录记为 `D=/private/tmp/claude-501/-Users-custw-Documents-code-topos/f335aa97-6c26-42a0-8d8c-ae94ef48b4e1/scratchpad`。
- 原始证据：`$D/codex/host-crash.ips`、`$D/device/home/logs/daemon.log`、`$D/device/tauri-dev.log`、终端描述符和 `users/plugin-native-grants.json`。未复制模型密钥或端点凭据。
- 崩溃时间：`2026-11-30 00:18:02.069 -0800`，pid `84148`，主线程，`EXC_CRASH / SIGABRT`。

二进制校验（SHA-256）：

| 当前文件                                                                                    | SHA-256                                                            |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `packages/topos-desktop/src-tauri/target/debug/topos-host`                                  | `e4b5a3af0e05c75de2eae013904145f40fe7fc2a6e6f17510128bf45cca4e79b` |
| `src-tauri/plugin-catalog/node_modules/node-pty/prebuilds/darwin-arm64/pty.node`            | `e6457d66f45af3facd02920a5b212164e80fe0bb758afe6e6eab1eceeba3fc9a` |
| `src-tauri/plugin-catalog/node_modules/@koromix/koffi-darwin-arm64/darwin_arm64/koffi.node` | `c91bf34ac350b0e35ecddf33555bed88a2873d5462f3160ee615d4a83ec29672` |

表内后两项路径相对 `packages/topos-desktop/`。

## 1. 真实入口、调用链与输入

用户所称「命令行终端授权」对应 `@topos/plugin-terminal` 的 `TerminalPane`（`packages/topos-plugin-terminal/src/surface/terminal-workspace.tsx`），不是外部代理的 `RunGrantButton`。

真实路径：

1. 「需要授权 · 允许在工作区执行命令」按钮 → `authorizeTerminal()` → `terminal.preferences.read` 获取 shell → `client.call('process-grants.authorize', ...)`。
2. `packages/topos-app/src/app/routing/plugin-surface-process-grants.tsx` 的授权桥调用 `plugin.process-grants.preview/confirm`（已有授权直接返回）；host 的 `process-grant-rpc.ts::confirmProcessGrants()`复核插件摘要、可执行文件路径与 SHA-256，写授权账本；此处本身不创建 PTY。
3. 按钮等待授权结果后立即 `callControl('terminal.open', { workspaceId, sessionId, requestId, columns:80, rows:24 })`。已有有效授权时仍会走后续创建，因此「点击授权就挂」的原生触发点实际在授权后的启动。
4. `control.ts::openTerminal()`先落盘 `state: starting` → `context.processTasks.open()` → `resolveShell()` → `attachment.processes.launch()`。
5. host `plugin-process-tasks.ts` 将当前工作区根绑定到运行作用域 → `host-process-policy-wire.ts` → Node API 的 `process-capability-provider.ts` → `process-policy.ts::launchAuthorized()`核对 manifest、deployment ceiling、grant、文件摘要、作用域和 cwd。
6. `local-process-deployment.ts::createLocalProcessPolicy()`装配 `createNodeProcessSupervisor()` → `node/supervisor.ts` 的 PTY 分支 → `node/pty-supervisor.ts::launchPty()` → 延迟 `createRequire(import.meta.url)('node-pty').spawn()` → `UnixTerminal` 构造器 → 原生 `PtyFork`。

事故输入和约束：

| 项目       | 证据及实际值                                                                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| shell      | 授权账本为 `shell-zsh`、canonical `/bin/zsh`；终端默认依次探测 zsh/bash/fish/sh，不直接使用 `$SHELL`                                                                                              |
| args、尺寸 | `[]`、80×24；尺寸通过 1–1000 整数验证                                                                                                                                                             |
| cwd        | `cwdKind: workspace`，经 host 验证真实路径、dev/ino；该会话工作区为 `dsh`，默认布局为 `$D/device/home/users/local/workspaces/dsh/files`。现场没有原生调用参数快照，不能断言崩溃瞬间解析值未被替换 |
| env        | 只继承 host 环境中的 `PATH`、`LANG`（缺少则省略），PTY 再加 `TERM=xterm-256color`；并非完整 process.env，现场值未记录                                                                             |
| 权限       | `pty:true`、`network:false`、`gui:false`、signals terminate/interrupt、readyDeadlineMs 5000、restart maxAttempts 0；grant 与 ceiling 交集通过后才进入 native                                      |
| 沙箱档位   | 这是公开 process capability 的授权监督路径；该 backend 直接创建 PTY，没有进入 `exec.runner`/seatbelt 的 workspace-write 沙箱。声明的 network/gui 限制不能当作本分支已施加 OS 沙箱的证据           |
| helper     | `node-pty/lib/unixTerminal.js` 从 native 模块同目录计算 `spawn-helper`；不是 shell 本体，也不是经 PATH 查找的 shell                                                                               |

描述符 `496e8877-9e7c-4765-959e-5bdd1374ff4d.json` 创建于 `08:18:01.978Z`，停在 revision 1 / `starting`，随后 `08:18:02.069Z` abort；与「store.write 完成、native 抛出后未走 JS catch 写 failed」相符。另两份终端描述符也停在 starting。

macOS `PtyFork` 的直接 throw 分支包括：11 个原生参数类型不匹配、`pty_posix_spawn` 的 err 非零、设置 master fd nonblocking 失败，及 N-API 转换错误。此实现用 `posix_spawn` 启动 helper，helper 才执行 chdir/exec shell。无效 cwd/目标 shell 也可能表现为 helper 已启动后退出，不能一概当作同步 `PtyFork` 异常。本事故的 `pty.node+0x1430` 紧接共享的 `__cxa_throw` 调用，覆盖 spawn 失败与 nonblocking 失败两条汇合路径；单凭栈不能区分。helper 权限与 chmod 单变量实验补足了这部分证据。

## 2. 原生加载与跨模块包装原因

### 没有 SEA

`packages/topos-desktop/scripts/build-sidecar.mjs` 明确复制 Node 本体作为 Tauri externalBin，执行 `sidecar/bin/topos-host.mjs`，再动态 import `dist/main.js`；保持包树，不用 SEA/postject。当前 `target/debug/topos-host` 是原生 Node 可执行文件，UUID `E6667961-178E-3F1D-A8C3-CAF589377CD1` 与事故一致。

PTY 经 CJS require 加载；Koffi 有 `system-secrets.ts` 的系统凭证访问、`process-birth.ts` 的 macOS libproc 访问等使用方。事故载入了两份 Koffi 映像（相同 UUID、不同基址），当前 sidecar 和 plugin-catalog 均包含其副本。报告路径经过脱敏，不能仅凭报告确定两份分别来自哪个目录，也不能确定第一次加载的具体 JS 调用者。两份都在 host 进程里，独立实验只加载一份便足够复现。

### 版本与异常模式

| 模块           | node-addon-api 来源           | 异常模式                                                                                                                                                 |
| -------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| node-pty 1.1.0 | 声明 `^7.1.0`，当前解析 7.1.1 | `binding.gyp`依赖 `node_addon_api_except`；`except.gypi`定义 `NAPI_CPP_EXCEPTIONS`，macOS 启用 C++ exceptions                                            |
| Koffi 3.1.5    | vendor README 标记 8.9.0      | CMake 定义 `NODE_ADDON_API_DISABLE_CPP_EXCEPTIONS`，编译 `-fno-exceptions -fno-rtti`；这是新版宏名，不能误写成它显式定义旧 `NAPI_DISABLE_CPP_EXCEPTIONS` |

vendor `napi.h` 兼容旧/新宏名；`napi-inl.h::WrapCallback()`仅启用 CPP_EXCEPTIONS 时捕获 `Napi::Error` 并转换成 JS 异常。Koffi 的版本直接 `return callback()`。本地源码只能证明当前依赖的构建意图，预编译文件的编译器命令和精确 vendor 提交未随包附带；二进制反汇编和复现则证明本次装入文件确有该语义差异。

### 二进制实证

执行 `dwarfdump --uuid`、`nm -m`、`otool -hv/-L/-tvV`，当前产物与报告 UUID 对应：

- PTY：`333B9B8F-3DBD-3733-BBB3-BC6679A9760C`，Mach-O `BUNDLE`。
- Koffi：`DA564458-2EB7-3DE9-9931-0E9A8F88FC02`，Mach-O `DYLIB`，install name `@rpath/koffi.node`。
- 两者均有 `TWOLEVEL WEAK_DEFINES BINDS_TO_WEAK`。**没有证据显示整个文件使用 flat namespace；实际头部是 TWOLEVEL。** `_napi_create_function` 等为 dynamically looked up，这也不等于整个映像为 flat namespace。
- 两者导出逐字相同的 `weak external`：

```text
__ZN4Napi7details12CallbackDataIPFNS_5ValueERKNS_12CallbackInfoEES2_E7WrapperEP10napi_env__P20napi_callback_info__
pty.node:   0x4c60
koffi.node: 0x75df8
```

- 事故 Wrapper `imageOffset=482864=0x75e30`，正是 Koffi Wrapper 内 `blr x8`（`0x75e2c`）返回地址；其目标进入 PTY `PtyFork`。因此不是符号化器凭空将 PTY 包装器误标为 Koffi。
- Koffi Wrapper 反汇编没有捕获路径；PTY 自身 Wrapper 转入 `WrapCallback` 的异常处理。PTY 链接 `___cxa_throw`、`___gxx_personality_v0`，Koffi 没有对应 C++ throw/personality 引用。
- Koffi CMake 的 `-fvisibility=hidden -fno-semantic-interposition`只在 `UNIX AND NOT APPLE` 分支；当前 Apple 二进制实际暴露这些 weak external 模板。

解释：Mach-O 弱定义合并使先加载映像提供该同名回调包装，模板符号名没有包含其异常配置。Koffi 的无 catch 版本可被拿来包裹 PTY 的函数指针，形成 ODR/异常配置冲突。TWOLEVEL 不阻止这种弱定义合并。先 Koffi/先 PTY 的对照实验确认加载顺序影响结果；本次没有拿到上游预编译链接命令，不虚构 `-flat_namespace` 链接选项。

## 3. 最小复现与单变量实验

本会话已经用独立子进程实测（未调用共享 host RPC）：

| helper          | 加载顺序    | 结果                                                                            |
| --------------- | ----------- | ------------------------------------------------------------------------------- |
| 原始 0644       | 仅 PTY      | status 42，catch 到 `posix_spawnp failed.`                                      |
| 原始 0644       | Koffi → PTY | status null，signal SIGABRT；stderr 为 `uncaught exception of type Napi::Error` |
| 原始 0644       | PTY → Koffi | status 42，可捕获相同错误                                                       |
| `/tmp`副本 0755 | 仅 PTY      | 回显 `R26H_OK`、exitCode 0、进程 status 0                                       |
| 同一副本 0755   | Koffi → PTY | 同样回显并正常退出                                                              |

后两项使用 `/bin/zsh`、args `[]`、cwd `/tmp`；shell profile 尝试写用户历史被本会话沙箱拒绝，但终端回显/退出成功。下面交接脚本加 `-f` 避开用户 profile；交付前已从文档提取并完整执行六组合矩阵，结果与上表一致，新增 0755 / PTY → Koffi 组合也正常退出。它仍不是原按钮全链路复现。

指挥可在仓库根运行下列完整命令；所有 chmod 都作用于新建临时副本，预期 abort 的进程也是脚本创建的独立子进程。不会改现有产物或 dev 数据。

```sh
node <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const base = path.resolve('packages/topos-desktop/src-tauri');
const runtime = base + '/target/debug/topos-host';
const modules = base + '/plugin-catalog/node_modules';
const tmp = fs.mkdtempSync('/private/tmp/r26h-repro-');
fs.cpSync(modules + '/node-pty', tmp + '/node-pty', { recursive: true });
const helper = tmp + '/node-pty/prebuilds/darwin-arm64/spawn-helper';
for (const mode of [0o644, 0o755]) {
  fs.chmodSync(helper, mode);
  for (const order of ['pty', 'koffi-pty', 'pty-koffi']) {
    const source = `
      const modules = ${JSON.stringify(modules)};
      const order = ${JSON.stringify(order)};
      if (order === 'koffi-pty') require(modules + '/koffi');
      const pty = require(${JSON.stringify(tmp + '/node-pty')});
      if (order === 'pty-koffi') require(modules + '/koffi');
      try {
        const child = pty.spawn('/bin/zsh', ['-f'], {
          cwd: '/tmp', cols: 80, rows: 24,
          env: { PATH: '/bin:/usr/bin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color' }
        });
        child.onData(data => process.stdout.write(data));
        child.onExit(exit => { console.log('EXIT', exit); process.exit(exit.exitCode); });
        child.write('echo R26H_OK; exit' + String.fromCharCode(13));
      } catch (error) { console.error('CAUGHT', error.message); process.exit(42); }
    `;
    const result = spawnSync(runtime, ['-e', source], { encoding: 'utf8', timeout: 5000 });
    console.log(JSON.stringify({ mode: mode.toString(8), order, status: result.status,
      signal: result.signal, error: result.error?.code,
      stdout: result.stdout, stderr: result.stderr }));
  }
}
console.log('临时副本：', tmp);
JS
```

区分产品故障与诊断沙箱限制：若 0755 所有组合仍失败，应保留 errno/退出信号并在沙箱外执行；不能把诊断沙箱的 PTY 拒绝反推成产品采用同一沙箱。要核实 exact errno，可用 `os.posix_spawn(helper, [helper, '/tmp', '/bin/zsh'], ...)` 对 0644 文件验证 EACCES；node-pty 原有错误文案没有保留 errno。

原按钮人工步骤：在隔离数据副本启动同一 dev 产物 → 打开有权访问的工作区任务 → 命令行终端 → 授权并确认 → 检查 terminal.open 与 host pid/信号。不能在当前共享实例反复点击来代替隔离实验。

### 产物权限形成路径

`node_modules/.pnpm/node-pty@1.1.0/.../prebuilds/darwin-arm64/spawn-helper`本身就是 0644；因此不能归罪于 Tauri 复制过程中「把 0755 丢了」。上游当前 post-install 脚本不修复 prebuild helper 执行位，桌面 `selectNativeDependencies()`只确认有 `.node`，随后复制保留现有权限，未验 helper 可执行。未取远端 npm tarball，无法进一步断言这是发布包原始权限还是本机安装过程改变。打包缺少必要的运行文件权限验收是已确认缺口。

## 4. 隔离的设计判断

应把 PTY 原生加载与操作放在**独立 OS 子进程**。原因是本次不是 JS rejection：host 内的任何 native abort/segfault 都能突破全部 JS 错误边界。worker_threads 共享进程，无法承受 SIGABRT。

可复用的现有机制在 `node/supervisor.ts::launchManaged()`：`process.execPath -e PROCESS_BOOTSTRAP`、IPC start 消息、stdout/stderr 管道、exit/error 收敛、进程组回收；`node/bootstrap.ts`在子进程使用 cross-spawn。PTY 分支却直接 `launchPty()`，没有复用这条隔离路径。core 的 `exec.runner` 是另一条穿沙箱的命令执行接缝，不能仅因名字相近便声称可原样替换交互 PTY。

建议保持 `ProcessSupervisor / DuplexProcess` 公开契约及 policy 授权在父进程内，增设通用 PTY helper 协议：start/ready/data/write/resize/interrupt/end/stop/exit；只在 helper 中 require node-pty，父进程不加载 PTY。复用现有作用域撤销、活动注册和进程退出回收。父进程必须处理 ready 前 abort、运行中 abort、EOF、重复 stop、撤权与退出交错，确保等待者结束且终端进入 failed/interrupted，其他会话继续工作。OS 子进程隔离是故障隔离，是否额外施加执行沙箱属于需另行明确的实现边界。

隔离不能代替修好 helper 或符号问题：helper 内若仍混载 Koffi，也可能继续 abort；但失败半径应被限制在该能力进程。

## 5. 启动超时：29.8 秒的实际位置

两个重启样本（mono 单位 ms）：

| UTC 时刻           |  lock | catalog | plugins |   ready |
| ------------------ | ----: | ------: | ------: | ------: |
| 06:06:57，普通启动 | 587.7 |   592.3 |  1308.6 |  1335.2 |
| 06:08:25，崩溃后   | 239.9 | 29843.6 | 30551.9 | 30567.9 |
| 08:18:02，崩溃后   | 414.5 | 29673.7 | 30478.6 | 30493.8 |

最后一次 lock→catalog 为 **29259.2ms**，catalog→plugins 仅 **804.9ms**。前一次分别是 29603.7ms、708.3ms。因此「full 校验花 29.8 秒」与代码打点及日志不符。

### full 的原因与缓存问题

`plugin-catalog-trust.ts`只比较 realpath 和排障环境变量，没有 catalog 结果缓存命中/失效机制：

- debug 壳 `plugin_catalog_from_paths()`优先 `src-tauri/plugin-catalog`，规避 target/debug 增量复制残留文件。
- 正在运行的 entry 位于 `target/debug/sidecar`，`shippedPluginCatalogRootOf()`推得 `target/debug/plugin-catalog`。
- 两者不同，正常返回 full。对当前产物函数实测：此组合返回 full，耗时 **0.266ms**。现场是否还设有 `TOPOS_PLUGIN_CATALOG_VERIFY=full` 未取证，但路径差异已经足够解释 full。
- V8 compile cache 是另一个机制；entry 在 import host 前 enable，日志稍后有 flush。无证据证明这次 cache 失效，不能用它解释锁后约 29 秒。

### 延迟最可能来源及证明边界

`main.ts`在 `startup.lock` 后依次做根层 stale temp 清理、outliveParent、`createLocalHistoryMaintenance(home).recover()`，然后才选择 catalog 模式。根层 temp 清理不递归。

`recover()`经 `withStorageMaintenanceGate()` → `runFileDocExclusive()` → proper-lockfile；锁位于 `storage-maintenance/.topos-doc-locks/<sha256(canonical gate path)>.lock`，`stale=30000`、`update=10000`、每 25ms 重试至 1200 次。native abort 不执行 finally 释放，下一次启动必须等租约过期，哪怕没有 active journal。

独立临时目录实验：构造 gate 残留锁，mtime 为当前时间减 1000ms，然后对该目录调用现有 `createLocalHistoryMaintenance(...).recover()`；结果 `recoveryMs=29021.72475`，没有 journal 也等待。此实验不接触现场数据、不修改实现。现场原锁已经消失，缺少其 mtime；准确结论是**高置信定位于此恢复租约，尚缺现场逐操作计时**，不是假装已经采样了当时每个 await。

可复验命令（仓库根，使用已存在 dist）：

```sh
node --input-type=module <<'JS'
import { mkdtemp, mkdir, utimes } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createLocalHistoryMaintenance } from './packages/topos-core/dist/node/deploy.js';
const root = await mkdtemp('/private/tmp/r26h-gate-');
const identity = path.join(root, 'storage-maintenance/gate').toLowerCase();
const digest = createHash('sha256').update(identity).digest('hex');
const lock = path.join(root, 'storage-maintenance/.topos-doc-locks', digest + '.lock');
await mkdir(lock, { recursive: true });
const time = new Date(Date.now() - 1000);
await utimes(lock, time, time);
const start = performance.now();
await createLocalHistoryMaintenance(root).recover();
console.log({ root, recoveryMs: performance.now() - start });
JS
```

### 壳预算与实际恢复

`src-tauri/src/lib.rs::await_endpoint()`每 100ms 轮询，预算 `LAUNCH_TIMEOUT_MS=30000`，从 spawn 后计时。该预算还包括 Node 模块装载、锁、catalog、host 装配和端点写出，无法包住一个自身可等 30 秒的恢复步骤。

08:18 样本：壳 `08:18:02.305Z`开始启动、`08:18:32.320Z`报超时，host `08:18:32.813Z` ready，晚约 **493ms**；壳随后 `08:18:34.413Z`已连接。06:08 样本也在超时后连接成功。因此不能写成「永远无法自动恢复」：准确现象是首次恢复尝试误报失败，稍后再次连接成功。壳超时分支 `keep_if_running()`保留句柄，没有杀掉正在恢复的 host。

## 6. 分项修复与有区分力的验证设计

以下按实施风险从低到高排列，同时列出事故处理优先级；本次均未实施。

| 建议                        | 实施风险 / 优先级    | 修复方向与区分性验收                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. 补齐 helper 产物验收     | 低 / P0              | 在依赖所有者/铺设阶段为 macOS helper 明确处理可执行位并在摘要生成前完成；门禁校验文件存在、目标架构、X_OK，且实际创建终端。将副本 helper 改坏为 0644，构建/产物验收必须失败；正常副本能回显并退出。不能只验证 `.node` 存在或 chmod 调用次数。不要直接修改已经记录摘要的 catalog                                                          |
| B. 壳等待预算覆盖恢复       | 低至中 / P1          | 根据锁恢复最坏等待 + 启动开销协调总预算，并让 UI 表达正在恢复，避免 30 秒刚过就宣告失败。用可控时钟/endpoint 状态测试 ready 在 30 秒之后仍正确连接，真正超时保留活进程，子进程提前退出则立即报告。单纯扩大数字不解决崩溃，也不保证慢磁盘无限期可用                                                                                       |
| C. 消除 native 弱符号冲突   | 中 / P0              | 在原生依赖构建/上游修复中使用模块私有 namespace 或正确的隐藏符号/导出清单，验证完整回调模板闭包；不要靠调整 import 顺序。检查 nm，并运行两种加载顺序 + helper 成功/失败矩阵；主动制造 native Napi::Error 时必须成为 JS 可捕获异常，父测试进程也必须存活。升级版本只有在目标二进制证明不再冲突后才算修复                                  |
| D. PTY 子进程隔离           | 中至高 / P0 架构补强 | 复用 supervisor/bootstrap 的 IPC 与回收模式，父 host 不加载 PTY。真实 helper 进程在 ready 前/后主动 abort，断言 host pid 未变、RPC 仍可用、其他会话仍执行、终端失败可恢复、写入/resize 等待者收敛，撤权及工作区关闭后无残留进程。只 mock `spawn` 抛 JS Error 杀不死旧缺陷                                                                |
| E. 加速死进程维护锁回收     | 高，存储一致性 / P1  | 先补 recover/acquire/release 分段计时与现场锁元数据证据，再设计带进程身份/租约所有权的回收。必须证明 PID 复用、活进程跨宿主访问、ABA、崩溃后未提交 journal 恢复都安全；不能见到单 daemon 锁就删全部 doc locks，其他进程也可能持有存储租约。用独立 owner 进程持锁→杀死→恢复，并另测活 owner 不能被抢、回滚资料完整。不得只缩短 stale 数字 |
| F. dev catalog 授信路径一致 | 中 / P2              | 统一 dev 装配的实际目录与被授信目录，保持来源可信，不允许任意外部目录结构校验放行。测试 source/target 增量残留、路径别名、强制 full 开关和非发行目录仍 full；测实际 catalog 发现耗时。本项仅减少约 0.7–0.8 秒校验开销，不是 29 秒延迟的根因修复                                                                                          |

最终真实入口回归：隔离数据副本中点击终端授权，确认授权账本范围正确，终端回显并退出；在失败注入下 host 持续提供其他会话服务；杀死有维护锁的 host 后启动，确认实际恢复及界面状态一致。按项目核心逻辑要求对回归做变异：分别恢复 0644、撤掉异常隔离、恢复 30 秒错误预算，相关验收必须转红；记录失败条数，不以文案/颜色断言替代行为证据。

## 7. 未覆盖项与本次验证

- 没有在当前共享桌面里再次点击授权；真实入口通过源码、磁盘状态、原事故堆栈关联，native 差分在独立子进程完成。
- 没有构建新 native 二进制、实施任一建议，不能声称问题已修复。
- 未验证 Windows/Linux 相同故障；Mach-O 弱定义解释限定为本机 arm64 产物。
- helper 原始发布归档权限、事故进程完整环境、第一份 Koffi 的确切加载者、事故维护锁 mtime 尚无现场证据。
- 实验包含一次临时副本终端输入转义写错而由父进程 timeout 终止；纠正为 `String.fromCharCode(13)` 后才获得上述成功回显/退出结果，未把 timeout 当作有效成功证据。
- 文档验证：Prettier 检查通过；从文档提取执行的六组合复现矩阵整体退出 0，预期失败组合的退出信号已逐项核对；维护锁复现 29021.72ms。Sumi `run check --tier delta --base 76b54dbee9622bef9e8e22b5dbdb903d765408e2` 回执 `PASS check#r20261130082725641-067fa7`，退出 0；5 条 info 为既有改动的 protected-paths 提示，无错误。第一次检查因期间编辑文档而作废，未作通过依据。本条回填后再次执行同一检查，最终回执在会话交付记录中。
