# 设计：随发行物的插件目录按位置授信

## 1. 威胁模型

| 攻击者能做到的事                                          | 全量校验挡得住吗 | 理由                                                                                                |
| --------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------- |
| 写安装目录（`.app/Contents/Resources`、免安装包解压目录） | 否               | 同一个人能改 `sidecar/dist/main.js` 或 `plugin-catalog.json` 里的摘要本身；宿主代码启动时不校验自己 |
| 写用户数据根（`TOPOS_HOME`）                              | 不相关           | 内置目录不在数据根下；installed 来源在数据根下，见 §4                                               |
| 控制后台服务的环境变量                                    | 否               | 能设 `TOPOS_PLUGIN_CATALOG_ROOT` 的人也能设 `NODE_OPTIONS=--require …`                              |
| 网络                                                      | 不相关           | 启动时不从网络取插件                                                                                |

结论：对**随本服务一起安装**的目录，逐字节摘要不是安全边界，只是一次完整性自检。完整性方面它
确实能发现「解压不完整、杀毒软件隔离了某个文件、字节损坏」——结构核对能发现前两类里入口文件缺失的
那部分，其余由插件模块加载失败兜底（落成该插件的激活失败，不拖垮其它插件）；排障时用 §5 的开关
强制全量。

macOS 的 `.app` 另有代码签名封印覆盖 Resources，这里**不依赖**它：Windows 免安装包没有等价物，
判据必须两个平台一致。

## 2. 哪一份目录算「随发行物」

判据只看位置：规范化（`realpath`）之后，目录根等于**本后台服务自己的包根的兄弟目录
`plugin-catalog`**。打包布局由 `topos-desktop/scripts/build-sidecar.mjs` 固定：

```text
<resources>/sidecar/{package.json,bin,dist}   ← @topos/host 原样，dist/main.js 在这里
<resources>/plugin-catalog/plugin-catalog.json
```

宿主由 `import.meta.url` 推出自己的包根（`dist/main.js` 上两级），再取 `../plugin-catalog`。
不比环境变量来源、不比「是不是壳拉起的」——壳也是用同一个环境变量交目录的，来源区分不出来；
位置才是授信理由（§1）本身。

推论：

- 发行包（macOS / Windows 安装版 / 免安装版）：命中，走结构核对。
- `prepare-bundle.mjs` 铺在 `src-tauri/` 下的开发包：`sidecar/` 与 `plugin-catalog/` 同样是兄弟，命中。
  这一份同样是「装好的」副本，与宿主代码一起铺出，理由一样成立。需要全量时用 §5 的开关。
- 从仓库直接跑 `packages/topos-host/dist/main.js` 并用环境变量指到别处的目录、命令行宿主、
  各包用例自造的目录：不命中，**照旧全量**。
- `realpath` 任一侧失败：不命中，全量（宁可慢，不可误判）。

## 3. 结构核对保留什么

全部不读文件内容，开销是若干次 `lstat`：

1. `plugin-catalog.json` 能解析（原有，`parseBundledPluginCatalog`）。
2. 生产依赖根在目录根内（原有）、是普通目录而不是符号链接（新增）。
3. 每个插件：包根在目录根内（原有）；入口在包根内（原有）；
   **包根等于 `packages/<pluginKey>/<摘要十六进制>`**（新增——内容寻址目录名与清单摘要一致，
   拦住「清单换了摘要、目录没换」或反之的错配）；包根是普通目录（新增）；
   `runtime.entry` 与声明了的 `migration.entry` 是普通文件（新增）。
4. 重复能力标识、模型槽声明问题（原有，与校验模式无关）。

失败码：目录名或包根形状不对 → `PLUGIN_PACKAGE_LAYOUT_INVALID`（新增）；入口缺失 →
`PLUGIN_ENTRY_INVALID`（原有）；生产依赖根缺失 → `PLUGIN_DEPENDENCY_ROOT_VIOLATION`（原有）。

## 4. 不保留什么 / 不变什么

- 不保留：随发行物目录在启动时对每个文件的 `readFile + sha256`。
- installed 来源（`<TOPOS_HOME>/plugins/`，`topos-unified-plugin-boundary` §9.3/§9.4）：**零变化**。
  现状是这条加载路径尚未实现（`PluginCandidateSource` 只有 `'bundled'`）；本裁决对它的约束是：
  实现时必须全量摘要并绑定授信，不得复用 `'structural'`。加载器缺省 `'full'`，只有组合根显式传
  `'structural'` 才会跳过。
- 不变：`@topos/cli` 仍全量；surface 资源服务前的包摘要复核（`plugin-surface.ts`）不变；packaged
  executable 启动前对可执行文件自身的 sha256 复核（unified-plugin-boundary §16 一带）不变；
  `prepare-bundle` / `stageWorkspaceBundledPluginCatalog` 生成时的摘要与目录名计算不变。

## 5. 回退开关

`TOPOS_PLUGIN_CATALOG_VERIFY=full`：强制全量，旧行为逐字节复现。保留理由：结构核对查不出内容损坏，
而「某个插件莫名其妙起不来」时，全量校验给的是精确到插件的 `PLUGIN_DIGEST_MISMATCH`，比模块加载报错
好排得多。只认 `full` 一个值；其它值（含空串）等于没设，不提供「强制跳过」——跳过只由位置判据给出。

## 6. 与既有裁决的关系

- **取代** `topos-portable-startup/design.md`「加载器不忽略任何扩展名，也不使用文件时间戳缓存替代校验。
  新增或修改发行文件仍使完整性校验失败」一条**对随发行物目录的适用**：随发行物目录不再在启动时做
  内容完整性校验，修改发行文件不再使加载失败（新增文件同理）。对非随发行物目录仍成立。本 change
  也不引入时间戳缓存——是不校验，不是缓存校验结果。
- **不冲突** `topos-unified-plugin-boundary`：§2 术语「bundled：构建期收入发行目录、摘要随发行物固定」
  与 §9.4/§14.2「bundled 插件随发行物受信」本来就是按来源授信；摘要仍随发行物固定（目录名即摘要），
  且仍是 surface、packaged executable 授权绑定的身份。§10 流水线里的 `digest` 一步对随发行物目录收窄为
  「摘要声明与内容寻址目录名一致」，对 installed 不变。installed 的定义「需要摘要授信」不变。
