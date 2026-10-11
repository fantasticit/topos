# 硬切桌面端打包验收（2026-10-11，HEAD `3e718d553`）

> 按 `.agents/skills/desktop-packaging/SKILL.md` 执行。对象：PR #237（`feat/plugin-hardcut-integration`）。
> 本机：macOS 26.6.2 / Apple Silicon；凡链接步骤一律临时带
> `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`（CLAUDE.md「已知欠账」，未写进任何脚本）。
> 全程未改任何源码。

## 0. 结论

| 项                                                  | 结论                                                                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| macOS aarch64（`.app` + dmg）                       | **通过**：签名、封存资源、包内 Node、sidecar 进业务逻辑、dmg 挂载点复验全部通过                                                                        |
| 包内 sidecar 下插件界面（CSP nonce / null 源 CORS） | **通过**：「我的文件」`library` 与记忆设置 `memory-settings` 在 Chromium 与 WKWebView 两种引擎下零 CSP / CORS 违规、样式全部带 nonce 生效              |
| `tauri://` 父源下插件 iframe 的安全上下文           | **WKWebView 合成探针实测为真**（父页与 iframe 均 `isSecureContext === true`、`crypto.randomUUID` 可用）；**真 `小搭.app` 进程内未实测**（原因见 §4.3） |
| Windows x64 交叉编译                                | 主程序与 Node 宿主均为正确 PE、`sidecar.json` 为目标值；NSIS 安装器因本机无 `makensis` 未产出（技能所述的可接受失败），已收免安装版 zip 并全部校验     |
| **Windows 包内混入 Mach-O**                         | **不通过——产品缺陷**：`plugin-catalog/` 里有 3 件 darwin-arm64 原生模块，且缺对应的 win32-x64 版本（§3.4）。按约定停在这里报告，未绕过                 |

## 1. 门禁与前置

- 门禁：本 HEAD 刚过 pre-push 完整门禁，源码未变，复用该证据。检查 `dist` 新鲜度时发现
  `packages/topos-cli` 有 1 个源文件新于其 `dist`，因此按要求先跑 `pnpm -r --no-bail build`，退出码 0。
- LFS：`git lfs ls-files | grep -v ' \* '` 无输出；桌宠图集 `file -b … | sort -u` 只有一种
  `RIFF (little-endian) data, Web/P image`。无需 `git lfs pull`。
- 产品名已是「小搭」（技能正文里的「象外」是旧名），下文产物名均以实际为准。

## 2. macOS（aarch64-apple-darwin）

命令（在 `packages/topos-desktop` 下）：

```bash
rm -rf src-tauri/binaries
SDKROOT=…/MacOSX26.5.sdk TOPOS_TARGET_TRIPLE=aarch64-apple-darwin \
  pnpm exec tauri build --target aarch64-apple-darwin      # 退出码 0
```

产物（`src-tauri/target/aarch64-apple-darwin/release/bundle/`）：

| 产物                         | 大小                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| `macos/小搭.app`             | 2.0 GB（`du -sh`）                                                                            |
| `dmg/小搭_0.0.1_aarch64.dmg` | 1,682,240,008 字节；sha256 `e50a340cb73939177c2aea68f59d46b75b9cddff58a6071edc14ba5afa66695c` |

校验：

| 命令                                                          | 输出摘要                                                                                                      |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `codesign --verify --deep --strict 小搭.app`                  | 退出码 0                                                                                                      |
| `codesign -dv --verbose=2 … \| grep Sealed`                   | `Sealed Resources version=2 rules=13 files=31601`；`flags=0x10002(adhoc,runtime)`                             |
| `Contents/MacOS/topos-host -e 'console.log(process.version)'` | `v24.21.0`（非 133）                                                                                          |
| `file -b Contents/MacOS/*`                                    | 两件均 `Mach-O 64-bit executable arm64`                                                                       |
| `Contents/Resources/sidecar/sidecar.json`                     | `triple: aarch64-apple-darwin`，`node: v24.21.0`                                                              |
| `topos-host topos-host.mjs --help`                            | 报 `DAEMON_ALREADY_RUNNING`（本机已装的 `小搭.app` 的后台服务占着缺省数据根）——按技能判**通过**：已进业务逻辑 |
| dmg 只读挂载后对挂载点上的 `小搭.app` 再验                    | `codesign --verify --deep --strict` 退出码 0；`Sealed Resources … files=31601`；包内 Node 打印 `v24.21.0`     |

**包内 Node 与 CI 不一致**：未给 `TOPOS_NODE_BINARY`，包里是构建机的 `v24.21.0`，而
`.github/workflows/desktop-release.yml` 的 `NODE_VERSION` 是 `22.17.0`。本包不能当「与发版包一致」的证据。

体积观察（不是本轮缺陷，记作事实）：`Contents/MacOS/topos-desktop` 491 MB（内嵌的 `topos-app/dist`
507 MB，其中 254 个桌宠 webp）；`Resources/plugin-catalog` 1.3 GB，其中 desktop-pet 一个包 944 MB——
包目录里 `assets/`（471 MB）与 `dist/`（472 MB）各一份同样的图集，`src/`、`test/` 也随包进了 catalog。
桌宠素材在发行物里实际出现三份。handoff §4 所记「约 1.1 GB」低估了。

## 3. Windows x64（x86_64-pc-windows-msvc，macOS 交叉编译）

### 3.1 备料（均放在会话 scratchpad，未进仓库）

| 料                         | 来源与核对                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node.exe`                 | `https://nodejs.org/dist/v22.17.0/node-v22.17.0-win-x64.zip`；sha256 `721ab118…98f85` 与官方 `SHASUMS256.txt` 一致；`file -b` = `PE32+ executable (console) x86-64` |
| `llvm-rc`                  | 从 `LLVM-23.1.1-macOS-ARM64.tar.xz` 流式抽取；814,736 字节；`otool -L` 只有 libSystem / libz / libc++                                                               |
| `cargo-xwin`               | 本机已有                                                                                                                                                            |
| `@koromix/koffi-win32-x64` | `node_modules/.pnpm` 里已有 3.1.5                                                                                                                                   |

### 3.2 打

```bash
rm -rf src-tauri/binaries
SDKROOT=…/MacOSX26.5.sdk RC=<scratchpad>/llvm/bin/llvm-rc \
TOPOS_TARGET_TRIPLE=x86_64-pc-windows-msvc \
TOPOS_NODE_BINARY=<scratchpad>/node-v22.17.0-win-x64/node.exe TOPOS_NODE_VERSION=v22.17.0 \
  pnpm exec tauri build --target x86_64-pc-windows-msvc --runner cargo-xwin
```

日志有 `Built application at: …/x86_64-pc-windows-msvc/release/topos-desktop.exe`，随后
`failed to run command makensis.exe: No such file or directory`——**NSIS 安装器未产出**（本机无
`makensis`），按技能收免安装版。

### 3.3 免安装版

布局以 `scripts/portable-package.mjs` 为准：直接调用它导出的 `preparePortableStaging` 铺 staging，
再用它的 `validatePortableTree` 校验（通过，返回目标 `sidecar.json`）。注意**实际布局比技能 §三 多两样**：
`plugin-catalog/` 目录与 `使用说明.txt`（技能正文仍写三样平铺，已过时）。压包按技能用 Python `zipfile`，
`relpath` 基准取 staging 父目录，`followlinks=True`。

产物：`packages/topos-desktop/src-tauri/target/portable/小搭-0.0.1-windows-x64-portable.zip`
——1,680,067,672 字节，31,625 个条目，sha256 `db4e43e34633a0c4230a3e888bb921f8f85f3bff5e774b8d126eec9cccb82520`。

| 校验                                                                            | 结果                                                                                                                                                               |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 非 ASCII 名字的 UTF-8 位（`flag_bits & 0x800`）                                 | 31,625 个名字全部含非 ASCII（顶层目录是中文），**未置位 0 个**                                                                                                     |
| 顶层（按 `/` 切前缀）                                                           | 只有 `小搭-0.0.1-windows-x64-portable`，与 `folderName` 一致                                                                                                       |
| 必需件                                                                          | `小搭.exe`、`topos-host.exe`、`使用说明.txt`、`sidecar/bin/topos-host.mjs`、`sidecar/sidecar.json`、`plugin-catalog/plugin-catalog.json`、koffi win32 `.node` 全在 |
| `testzip()`                                                                     | `None`                                                                                                                                                             |
| `__MACOSX` / `.DS_Store`                                                        | 0                                                                                                                                                                  |
| `file -b 小搭.exe`                                                              | `PE32+ executable (GUI) x86-64, for MS Windows`                                                                                                                    |
| `file -b topos-host.exe`（及 `binaries/topos-host-x86_64-pc-windows-msvc.exe`） | `PE32+ executable (console) x86-64`                                                                                                                                |
| `file -b sidecar/…/koffi-win32-x64/win32_x64/koffi.node`                        | `PE32+ executable (DLL) (console) x86-64`                                                                                                                          |
| 包内 `sidecar/sidecar.json`                                                     | `triple: x86_64-pc-windows-msvc`，`node: v22.17.0`                                                                                                                 |
| **全包 `file` 扫 Mach-O**                                                       | **3 件，见下**                                                                                                                                                     |

### 3.4 缺陷：Windows 包的 `plugin-catalog/` 混入 darwin-arm64 原生模块

解出 zip 全量 `file` 扫描，Mach-O 只出现在 `plugin-catalog/`（`sidecar/` 干净）：

```
plugin-catalog/node_modules/@img/sharp-libvips-darwin-arm64/lib/libvips-cpp.8.17.2.dylib: Mach-O 64-bit dynamically linked shared library arm64
plugin-catalog/node_modules/@img/sharp-darwin-arm64/lib/sharp-darwin-arm64.node:          Mach-O 64-bit bundle arm64
plugin-catalog/node_modules/@koromix/koffi-darwin-arm64/darwin_arm64/koffi.node:          Mach-O 64-bit dynamically linked shared library arm64
```

同一目录下**没有** `@img/sharp-win32-x64`，也**没有** `@koromix/koffi-win32-x64`（`ls plugin-catalog/node_modules/@img` 只有
`colour`、`sharp-darwin-arm64`、`sharp-libvips-darwin-arm64`；`@koromix` 只有 `koffi-darwin-arm64`）。

根因（读代码定位，未改）：`scripts/build-sidecar.mjs` 的 `stagePluginCatalog(target)` **不接收三元组**，
直接调 `@topos/plugin-runtime` 的 `stageWorkspaceBundledPluginCatalog(repoRoot, policy, 'desktop', target)`，
按构建机已安装的 `node_modules` 复制依赖闭包；pnpm 只装本机平台的可选原生包，于是交叉打包时 catalog
里是宿主平台的料。sidecar 那一侧早有按目标三元组换 koffi 的逻辑（`koffiNativePackage(triple)` /
`stageWindowsLauncher`），catalog 这条新路径没有同样的处理。`origin/main` 上没有 `plugin-catalog`，
`@topos/plugin-node-api` 也不依赖 koffi——这条路径是本 PR 引入的。

预期在 Windows 上的后果（**推断，未在 Windows 实机验证**）：

- `@topos/plugin-node-api/src/node/supervisor.ts` 在 `process.platform === 'win32'` 时
  `await import('./windows-job.js')`，后者顶层 `import koffi from 'koffi'`；catalog 里的 koffi 找不到
  win32-x64 的 `.node`，**凡经该监督器起子进程的插件在 Windows 上会在这一步失败**（依赖 plugin-node-api 的插件
  有 artifact、assistant-channels、automation、app-theme、context、external-agent、image-understanding、mcp 等）。
- `@topos/plugin-desktop-pet` 的 `store.ts` 静态引入 `pet-media-validation.ts`，后者顶层 `import sharp from 'sharp'`；
  无 win32 运行时，桌宠插件在 Windows 上激活即失败。

CI 的 Windows 包在原生 runner 上打，pnpm 装的是 win32 原生包，**这条缺陷大概率只影响本机交叉编译产物**；
但 CI 上的 macOS x64 切包（若在 arm64 runner 上打）会命中同一形状，未验证。

## 4. 运行验收（macOS 打包产物）

### 4.1 包内 sidecar + 无头 Chromium（判据同 `surface-browser-isolation-wire`）

做法：用 `小搭.app/Contents/MacOS/topos-host` 跑 `Contents/Resources/sidecar/bin/topos-host.mjs`，临时
`TOPOS_HOME`，`TOPOS_PLUGIN_CATALOG_ROOT` 指向包内 `Contents/Resources/plugin-catalog`；读 `daemon.json`、
`POST /bootstrap` 兑会话凭证、经 `/control` WebSocket 建工作区、`plugin.list`、`plugin.surface.open`；
Playwright Chromium 在回环父页里以 `sandbox="allow-scripts"` iframe 载入界面，替身父页按协议握手并把
`control.call` 转成 `plugin.call`。每个界面跑两遍：摘掉 `crypto.randomUUID`（演非安全上下文）与不摘。

- `plugin.list`：26 个插件，全部 `active`。
- `library`：`blocked: []`；`<style>` 37 个，`sheet === null` 0 个，无 nonce 0 个；组件根 `box-sizing: border-box`；
  实际发出的调用 `appearance.tokens`、`library.search-all`、`topic.subscribe`、`workspace.list`、`conversation.list`。
- `memory-settings`：`blocked: []`；`<style>` 13 个，0 / 0；`border-box`；调用 `memory.list`、
  `memory.proposals.list`、`memory.settings.get` 等。
- 摘掉 `randomUUID` 两个界面结果相同。sidecar 日志无 CSP / CORS / 激活失败行。
- 附加：父页换成 `http://tauri.localhost:<port>`（Windows WebView2 下 Tauri 的缺省父源；`tauri.conf.json` 未开
  `useHttpsScheme`）载入 `library`，iframe `isSecureContext: true`、`randomUUID` 可用、零违规——这是 Chromium 对
  `*.localhost` 的处理，**不等于在 WebView2 实机验证过**。

截图：`../assets/hardcut-packaged-chromium-library.png`、`../assets/hardcut-packaged-chromium-memory-settings.png`。

### 4.2 包内 sidecar + WKWebView 合成探针（`tauri://` 父源）

做法：在 scratchpad 写一个 Swift 小程序（不进仓库），`WKWebViewConfiguration.setURLSchemeHandler` 注册 `tauri`
scheme 并以 `tauri://localhost/index.html` 作父页——与 wry 0.55.1 的做法一致（`wkwebview/mod.rs` 只调
`setURLSchemeHandler`，没有登记为安全 scheme）；父页响应头带上 `tauri.conf.json` 里 `app.security.csp` 原样拼出的
CSP，握手桥接脚本放成同源外链（`script-src 'self'`）；`WKUserScript(forMainFrameOnly: false)` 向所有 frame
注入探针，监听 `securitypolicyviolation` / `error` / `unhandledrejection` 并上报 `isSecureContext`、`randomUUID`、
样式情况。对象仍是包内 sidecar 与包内 catalog。

| frame                    | origin              | isSecureContext | randomUUID | style / 失效 / 无 nonce | ant 节点 | box-sizing | 违规 |
| ------------------------ | ------------------- | --------------- | ---------- | ----------------------- | -------- | ---------- | ---- |
| 父页                     | `tauri://localhost` | true            | 可用       | —                       | —        | —          | 0    |
| `library` iframe         | `null`              | **true**        | 可用       | 37 / 0 / 0              | 41       | border-box | 0    |
| `memory-settings` iframe | `null`              | **true**        | 可用       | 13 / 0 / 0              | 9        | border-box | 0    |

区分力对照：把父页 CSP 换成 `frame-src 'self'` 后，探针当场上报 `CSP-VIOLATION frame-src http://127.0.0.1:<port>`，
说明「零违规」不是探针失明。

截图：`../assets/hardcut-packaged-wkwebview-library.png`、`../assets/hardcut-packaged-wkwebview-memory-settings.png`。

### 4.3 未做 / 未核实项与原因

- **真 `小搭.app` 的 GUI 运行未做。** 本机 `/Applications/小搭.app` 正在运行（同一 bundle id `dev.topos.desktop`）。
  `tauri-plugin-single-instance` 2.4.4 在 macOS 上用固定路径 `/tmp/dev_topos_desktop_si.sock`，再启动一份只会把
  参数转给用户那个实例并退出；WebView 数据目录也按 bundle id 共享。不退出用户正在使用的应用就无法在真应用里
  测，故未做。§4.2 的合成探针与真应用的差别：wry 可能有未覆盖的 WebView 配置；Tauri 对自家页面注入的 CSP nonce/hash
  未复刻。
- **pptx「复制幻灯片」未触发。** `@nslide/sdk-react` 那处 `crypto.randomUUID()` 在 slides 复制逻辑里（`dist/index.js`），
  而 `PptxPreview` 走 `createSlidePreview` 只读预览，未在界面上找到可触发路径，没有真机 GUI 也无从点。间接证据：
  §4.2 中 `tauri://` 父页与插件 iframe 里 `randomUUID` 均可用，macOS 上该路径不应因安全上下文报错；Windows 未验证。
- **Windows 真机运行**：本机无 Windows，安装器、免安装版能否起来、§3.4 的预期后果均未实机验证。

## 5. 产物与临时物

- 产物留在 worktree 的 `target/` 下（已被 git 忽略）：`.app`、dmg、`x86_64-pc-windows-msvc/release/{topos-desktop.exe,topos-host.exe}`、
  `target/portable/小搭-0.0.1-windows-x64-portable.zip`。
- 下载件、`llvm-rc`、探针脚本与 Swift 程序、临时 `TOPOS_HOME` 均在会话 scratchpad，未进仓库。
- `src-tauri/binaries/` 当前是 Windows 那份（`topos-host-x86_64-pc-windows-msvc.exe`）；下次打别的 triple 前照技能先清。
