# 任务

- [x] 1. 写 proposal / design / tasks，核对与 `topos-portable-startup`、`topos-unified-plugin-boundary` 的关系。
- [x] 2. 加载器 `contentVerification`：先写失败用例（结构模式下摘要函数零调用；结构缺失仍拒；
      全量模式篡改一字节仍拒），再实现。
- [x] 3. 宿主判定与接线：随发行物判据 + `TOPOS_PLUGIN_CATALOG_VERIFY=full`；接线用例走 `startDaemon`。
- [x] 4. 手工变异：结构模式改回全量 / 全量模式也跳过 / 宿主判据恒真，记录红几条后逐字节还原。
- [x] 5. 真实铺包测量：改前改后各 5 次，spawn 到 `"ready":true` 的中位数，见 verification.md。
- [x] 6. 受影响包的用例、typecheck、lint。

## 已知口子

- surface 资源每次请求前对整个插件包重算摘要（`topos-host/src/plugin-surface.ts` 的 `safeResource`），
  按本裁决的理由对随发行物插件同样多余，且是运行期按请求付费；本 change 不动，留给后续。
- 结构核对查不出文件内容损坏，靠模块加载失败兜底，排障用 `TOPOS_PLUGIN_CATALOG_VERIFY=full`。
- installed 来源加载路径尚不存在；本 change 只约束它将来必须全量。
- `prepare-bundle` 铺在 `src-tauri/` 下的开发包同样命中位置判据、走结构核对（design §2 已写明理由）。
- 未做推送前的独立 review，未推送、未建 PR。
