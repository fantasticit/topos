# 象外桌面端

Tauri 2 薄壳：系统 WebView、窗口与捆绑的 Node sidecar。桌面领域能力运行在插件及 `@topos/host` 中，不在 Rust 壳内实现；不捆绑 Chromium。

## 职责与依赖

| 部分                                                         | 职责                                             |
| ------------------------------------------------------------ | ------------------------------------------------ |
| [@topos/host](../topos-host)                                 | 桌面组合根、通用控制面、多会话与插件资源生命周期 |
| [@topos/app](../topos-app)                                   | WebView 界面、通用状态与插件 slot 消费           |
| [@topos/builtin-plugins](../topos-builtin-plugins/README.md) | 官方插件唯一聚合目录，不是第三个组合根           |
| [@topos/ui-extension](../topos-ui-extension/README.md)       | 插件 UI 的挂载、呈现与宿主服务契约               |
| `topos-desktop`                                              | 窗口、sidecar 启停、凭据交接与受控资源访问       |

官方插件各自携带 Node 入口、提示词/资产与独立 UI bundle。App 通过通用加载器与 SDK 挂载插件，不因增加一个插件而增加 Rust 命令或 App 业务分支。插件 UI 与 App 同 realm，授信加载不等于进程隔离。

与 CLI 共享核心协议和数据布局，但 GUI 不 `spawn('topos')`、不 import CLI，也不借用 CLI 会话进程。同一会话的写入通过锁互斥。数据根可共享，私有配置来源仍由各宿主决定，例如桌面持久化能力开关不自动成为 CLI 环境开关。

架构与发行约束见 [插件纵向切片设计](../../openspec/changes/topos-plugin-vertical-slice/design.md)。

## 发行包如何组成

[tauri.conf.json](./src-tauri/tauri.conf.json) 的 `beforeBuildCommand` 调用 [prepare-bundle.mjs](./scripts/prepare-bundle.mjs)：

1. 从 host 的生产 `workspace:` 依赖递归生成工作区包闭包，交给 pnpm 按依赖顺序构建。
2. 构建 App，包括最终需要的插件界面产物。
3. [build-sidecar.mjs](./scripts/build-sidecar.mjs) 保留包布局，铺设 JS、提示词、资产与依赖，再放入目标 Node。

工作区清单的唯一推导入口是 [sidecar-workspace-packages.mjs](./scripts/sidecar-workspace-packages.mjs)。它按实际包名映射目录，不猜目录命名，也不复制官方插件名单；重复包名、缺失依赖和依赖循环明确失败。新增官方插件经 catalog 接入后，桌面不需要再改第二份铺包表。

外部硬依赖由 [stage-runtime-dependencies.mjs](./scripts/stage-runtime-dependencies.mjs) 从真实消费者位置解析并递归铺设。相同可见版本可共享，版本冲突保留消费者局部副本；不能用开发树的提升布局掩盖发行树缺项。目标平台的原生依赖仍需单独核对。

主要产物：

```text
src-tauri/
  binaries/topos-host-<目标三元组>[.exe]   Node 可执行文件，作为 externalBin
  sidecar/                               host 包与生产依赖树，作为 resources
    bin/topos-host.mjs
    dist/
    node_modules/
```

Node 侧保留包树而不打成单个 JS 文件，是为了维持 `import.meta.url` 定位提示词、资产与插件资源的语义。官方插件 Node 清单入口为 `dist/plugin-entry.js`；UI 清单指向自包含的 `dist/ui/bundle.js`，样式随 bundle 分发。两类入口不要混用。

macOS 安装后 Node 位于 `Contents/MacOS/topos-host`，资源树位于 `Contents/Resources/sidecar/`。Windows 的主程序、`topos-host.exe` 与 `sidecar/` 必须保持约定相对位置，不能只分发主程序。

不压缩 Node 二进制。安装包、未压缩 sidecar 与磁盘占用是不同口径，体积以当次目标产物实测为准；不再用早期体积目标描述当前发行包。

## 构建

以下命令从仓库根运行。本机默认目标：

```sh
pnpm --filter topos-desktop exec tauri build
```

明确指定 macOS arm64 目标时，环境变量和 Tauri 参数必须一致：

```sh
TOPOS_TARGET_TRIPLE=aarch64-apple-darwin \
  pnpm --filter topos-desktop exec tauri build --target aarch64-apple-darwin
```

构建产物位于 `src-tauri/target/` 对应目标的 release/bundle 目录。改变架构时，还必须使用目标架构的 Node 与原生模块；只换 `--target` 不够。

发行流水线见 [desktop-release.yml](../../.github/workflows/desktop-release.yml)，各目标采用原生 runner。Linux 使用系统 WebKitGTK，安装依赖以发行说明为准。签名、公证、更新器配置是独立的发行事项，构建成功不代表已经配置或发布。

### 交叉编译与 Windows 免安装版

本机交叉编译可用于自验，不代替原生目标上的发行验证。必须同时准备：

- 目标平台与架构的 Node，通过 `TOPOS_NODE_BINARY` 显式指定；
- 目标平台的原生模块，例如 Windows x64 的 koffi；
- 目标 Rust 工具链与链接环境，例如 macOS 上的 cargo-xwin。

示例中 `/路径/node.exe` 必须替换为已准备的 Windows x64 Node：

```sh
TOPOS_TARGET_TRIPLE=x86_64-pc-windows-msvc \
TOPOS_NODE_BINARY=/路径/node.exe \
  pnpm --filter topos-desktop exec tauri build \
    --target x86_64-pc-windows-msvc --runner cargo-xwin
```

构建脚本会校验 Node 文件格式，不再静默把 Mach-O 装成 Windows 的 PE 文件；格式检查不能替代实际架构与启动验证。

Windows x64 免安装版由专用入口生成；**以下命令仅在 Windows x64 原生环境执行**，不用于 macOS 交叉编译：

```sh
pnpm --filter topos-desktop package:portable
```

它是包含主程序、Node 与完整 sidecar 的 ZIP，不是单个 exe。缓存、工具链准备、输出位置与交叉编译步骤统一见 [桌面打包技能](../../.agents/skills/desktop-packaging/SKILL.md)，本 README 不维护第二份完整操作手册。

## 验证

```sh
pnpm --filter topos-desktop typecheck
pnpm --filter topos-desktop lint
pnpm --filter topos-desktop test:coverage
```

`test` 与 `test:coverage` 都会先准备真实 bundle，然后执行 Vitest 与 Rust `cargo test`；仅跑 Vitest 不等于完成桌面验收。这会构建其他工作区包，不应与改动同一批源码的构建并行。

发行还需核对实际产物：

- 用 `file -b` 检查主程序、捆绑 Node、koffi `.node` 的平台和架构。
- 使用发行树自己的 Node 和依赖启动，不依赖开发树 `NODE_PATH` 或源码别名。
- 验证 sidecar 就绪、凭据引导与消费、正常停机，以及插件入口/提示词/UI 资源可加载。
- 检查包内相对布局，记录当次体积；`sidecar.json` 的构建机 Node 版本不能证明目标 Node 版本。

依赖闭包、真实加载与启动的回归见 [sidecar-bundle.test.ts](./test/sidecar-bundle.test.ts) 和 [sidecar-workspace-packages.test.ts](./test/sidecar-workspace-packages.test.ts)。测试通过与生成了可分发安装器是两件事。

## 本机联调与现场导出

```sh
pnpm --filter topos-desktop dev
```

开发入口会准备 App 开发服务。需要单独排查宿主时，可使用隔离数据目录：

```sh
pnpm --filter @topos/host exec topos-host --home <隔离数据目录>
```

在界面配置模型后，验证工作区、并行会话与各会话内的审批归属。导出某次运行现场使用 `topos report <runId>`，参数是位置参数，不是 `--run`；详情见 [CLI README](../topos-cli/README.md)。
