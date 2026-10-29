# 验证记录（2026-10-29，macOS arm64）

## 测量

铺包：`node packages/topos-desktop/scripts/prepare-bundle.mjs`（plugin-catalog 15,966 个文件、347 MB）。
每轮新开 `TOPOS_HOME`（scratchpad 下），起 `src-tauri/binaries/topos-host-aarch64-apple-darwin
src-tauri/sidecar/bin/topos-host.mjs`，计 spawn 到 stderr 出现 `"ready":true` 的毫秒数。没有碰 `~/.topos`。

**干扰**：全程 load average 45–62（18 核），其它任务的 vitest / cargo / node 同时在跑。绝对值偏大、
方差大，只能看相对差距。所有轮次 28 个插件均未被拒绝。

| 批次                                | 5 次（ms）                       | 中位 |
| ----------------------------------- | -------------------------------- | ---- |
| 改前（origin/main 铺包，单独一批）  | 1794 / 2191 / 1911 / 1777 / 1874 | 1874 |
| 改后，交替成对 · 结构核对           | 955 / 1255 / 1330 / 1389 / 1604  | 1330 |
| 改后，交替成对 · `VERIFY=full` 全量 | 1679 / 2262 / 2441 / 2476 / 2191 | 2262 |

交替成对那两行是同一时段、同一份包，最能说明问题：中位差约 0.9 s，与诊断里摘要单项的
0.65–0.85 s 同量级。另有两批非交替的结构核对（中位 2253、1441）和一批全量（中位 3380），负载漂移明显，
不作结论。Windows 冷缓存没有测；按机制，省下的是诊断记录的首轮 56.7–117.8 s 中的摘要部分。

在包内确认判据真的命中：用包内 Node 导入 `sidecar/dist/plugin-catalog-trust.js`，
`shippedPluginCatalogRootOf()` 解析为 `src-tauri/plugin-catalog`，判定 `structural`。

## 变异检验（改坏 → 跑用例 → 逐字节还原，`shasum -c` 确认）

范围：runtime 的 `bundled-structure` / `bundled-loader` / `workspace-catalog*`（25 条）与 host 的
`plugin-catalog-trust`（7 条）。

| 变异                                    | runtime 红 | host 红 |
| --------------------------------------- | ---------- | ------- |
| M1 结构模式改回全量（loader 恒 `full`） | 8          | 1       |
| M2 全量也跳过（loader 恒 `structural`） | 9          | 2       |
| M3 宿主判据恒为 `structural`            | 0          | 2       |
| M4 删掉目录名与摘要一致的核对           | 2          | 0       |
| M5 `main.ts` 不把判定结果传下去         | —          | 1       |

M3 在 runtime 侧不红是预期的（判据不在那一层）。

## 回归

- `@topos/plugin-runtime`：全量 49 个文件 401 条通过；typecheck、lint 通过。
- `@topos/host`：`daemon-lifecycle`、`plugin-catalog-trust`、`plugin-surface-rpc`、`plugin-enablement-rpc`、
  `plugin-surface-headers` 共 59 条通过；typecheck 通过。
- `@topos/plugin-acceptance`：`test/catalog/*`、`automation-manual-run-wire`、`model-purpose-claims`、
  `artifact-command-wire` 共 55 条通过。
- `@topos/cli`：`plugin-runtime-wire`、`plugin-cli-wire`、`plugin-session-holder-wire` 10 条通过。
- Sumi `run check` 通过。
