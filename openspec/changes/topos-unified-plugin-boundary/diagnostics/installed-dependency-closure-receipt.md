# Installed dependency closure、v2 seal 与 resolution receipt 实施诊断

> 日期：2026-10-06
>
> 范围：`@topos/plugin-runtime` 的 installed object staging 与未来 generation executor 之间的不可变边界
>
> 前置：A1 content-addressed staging（`622cd394`）与 A2.0 installed 主进程 loader 物理删除
>
> 非目标：approval ledger、migration、behavior activation、Host/App/CLI 产品面、process capability broker

## 一、结论

A1 解决了“插件自身目录复制期间变化”和“半发布对象可见”问题，但当前 object 还不是可执行对象：

1. `COMMITTED.json` v1 只保存 `{version:1,digest}`，`digest` 只覆盖 `package/`；
2. staging 只复制安装候选自身目录，候选从父 `node_modules`、全局目录或包管理器 store 解析到的依赖不在
   object identity 中；
3. object 没有文件 inventory、package graph、条件集或 resolution receipt；
4. `verifyObject()` 只重算 `package/` 摘要，缺 receipt 的对象仍会被自动补 seal；
5. `runtime-dependencies.ts` 是发行构建期的 workspace 依赖排布工具，不具备 installed 所需的 source
   身份复验、closed-schema receipt、跨进程 publication 或执行期 fail-closed 语义；
6. A2.0 已正确保证 installed candidate 没有 `load*`。在 v2 object、受限 resolver 与 generation 子进程
   完成前，必须保持这一状态，不能为测试方便恢复主进程 import。

因此 A2.1 不是“给 v1 seal 再加一个依赖摘要字段”。最小安全闭环是：

```text
显式安装快照根
  → 逐 package 解析真实 dependency graph
  → 复制并复验每个 package 的独立内容
  → 构造无 symlink/hardlink 的 closure tree
  → 从 closure tree 生成有限、规范化的 resolution receipt
  → 对 payload inventory + receipt 做 object digest
  → 写 v2 seal 并原子发布
  → generation executor 只读取 v2 seal/receipt，绝不调用 Node 默认父目录回退
```

v1 object 可以继续作为“已观察、不可执行”的 catalog 资料，但**不得**被 future executor、migration 或
compat loader 接受。不能把 v1 原地升级为 v2；必须从 source 重建一个新 object identity。

## 二、当前事实与断点

### 2.1 A1 已经成立的边界

- `installed-staging.ts:72-109` 拒绝 source/object 内的 symlink、非普通文件与硬链接别名；复制结果不保留
  指向 source 的链接。
- `installed-staging.ts:131-159` 在发布前 fsync 完整树，并移除写权限、保留 packaged executable 的执行位。
- `installed-staging.ts:321-364` 在每 digest publication lock 内复制、复验、rename、写 seal；无 seal 的
  final directory 不会被普通 discovery 当成另一个安装候选。
- `runtime-installed-discovery.ts:23-34` 已把 Filesystem Host 的 installed discovery 真实接到 staged root。
- A2.0 后 `InstalledPluginCandidate` 不含任何 `load*`，`installed-discovery.ts:105-144` 只返回 manifest、
  staged package root、digest、eligibility 与 compat identity。

这些能力应保留，不重写 publication lock，也不把依赖闭包塞回 mutable source candidate。

### 2.2 v1 seal 没有绑定的事实

`installed-staging.ts:220-272` 的 v1 reader/writer只解析一个字符串 digest；`verifyObject()` 在
`242-263` 只验证：

- object/package 是真实目录；
- package 仍位于 object 内；
- package 树合法；
- `pluginPackageDigest(packageRoot) === digest`。

它没有检查 object 根的其它文件，也没有 receipt。`reuseOrRecoverObject()` 在 `289-305` 看到无 seal 但
`package/` 合法时会补写 v1 seal。若直接在 object 根增加 `node_modules/` 或 `RESOLUTION.json` 而不升级
reader，这些字节既不进 digest，也不影响恢复判定，是明确的 TOCTOU/替换口。

### 2.3 现有发行依赖工具不能直接复用

`runtime-dependencies.ts` 可以作为“按真实 consumer 解析多版本依赖”的算法参考，但不能成为 installed
provider：

- `104-182` 使用当前主进程 `createRequire()` 与搜索路径寻找包根；这会看到 Host/CLI/workspace 的父
  `node_modules`；
- `230-255` 递归读取 package dependencies，但没有在读取前后复验 package realpath/inode/bytes；
- `276-315` 通过调用方 copy callback 排布 `node_modules`，没有 object inventory、receipt、seal 或
  publication lock；
- 它服务于发行构建，允许 workspace 特例和 canonical hoist；installed 必须保存“每个消费者实际命中的
  child identity”，不能把同名包全局 canonicalize 后改变 Node 语义。

可复用的是 dependency/optionalDependency 的解析顺序与目标平台过滤思路，不可复用其信任边界。

## 三、source snapshot 与闭包模型

### 3.1 输入不是任意宿主搜索路径

组合根或安装器必须把以下数据作为 staging provider 的显式输入：

```ts
interface InstalledPackageSnapshotRequest {
  readonly pluginRoot: string;
  readonly installationRoots: readonly string[];
  readonly target: {
    readonly platform: NodeJS.Platform;
    readonly arch: string;
    readonly nodeVersion: string;
    readonly modulesAbi: string;
  };
}
```

`installationRoots` 是本次安装事务拥有的、可解析依赖来源白名单，不得默认为 workspace root、Host/CLI
`node_modules`、`NODE_PATH`、全局 npm root 或用户主目录。当前仓库没有 installed package installer/lock
receipt，因此在它出现前，唯一安全输入是一个已物化、无链接、独占的 unpacked installation snapshot；
找不到 required dependency 时拒绝，不向父目录退回。

source snapshot 中的 package root 可以由安装器解析 symlink 后显式列入白名单，但 object copy 结果必须
是独立普通文件。A2.1 初版继续拒绝 source hardlink；若未来支持 pnpm store hardlink，必须改为 no-follow
open + inode/size/mtime/bytes 前后复验并在 object 中打散，不能简单删除 `nlink !== 1` 检查。

### 3.2 graph 节点与边

节点身份不是包名，而是：

```text
source realpath snapshot
  + package.json bytes digest
  + 完整 package payload digest
  + target platform/arch
```

每个节点记录 `{nodeId,name,version,root,payloadDigest}`；每条边记录
`{consumerNodeId,dependencyName,kind,targetNodeId}`。同名不同版本必须是不同节点；同一包被多个消费者命中
同一 bytes 时才允许去重。

依赖字段规则：

- `dependencies`：required；缺失、range 不匹配或 source 变化均拒绝；
- `optionalDependencies`：仅在无法解析或目标平台明确不匹配时省略，并把 omission 原因写入 receipt；其它
  I/O/解析错误不得伪装成 optional；
- `peerDependencies`：属于运行期解析事实。必须由显式 installation snapshot 提供并写成 consumer edge；
  缺 required peer 时拒绝，`peerDependenciesMeta.optional` 才允许省略；
- `devDependencies`：不进入 closure；入口若运行期依赖它，receipt 生成或 executor resolve 时拒绝；
- platform-owned RPC SDK：必须作为 bootstrap 自己的受信模块或显式 sealed package 提供，不得从 Host
  父 `node_modules` 借用。

每个 package 的 payload copy 排除 package manager 的 `node_modules` 布局本身；依赖按 graph 独立复制到
`closure/<nodeId>/package/`。否则 pnpm/yarn 的 symlink/硬链接布局会重新把 source store 带进 object。

### 3.3 object v2 目录

```text
objects/sha256/<objectDigest>/
  package/                              # root plugin payload
  closure/<nodeId>/package/             # dependency payloads
  RESOLUTION.json                       # canonical closed-schema receipt
  COMMITTED.json                        # 最后发布的 v2 seal
```

`nodeId` 是 receipt 内稳定的逻辑 id，不直接信任包名或 source path。object 中不得保存绝对 source path；
诊断只在 publication rejection 中返回 source path，public catalog 仍只暴露 staged root 与 digest。

## 四、resolution receipt 的有限闭集

### 4.1 为什么不能只保存 package-lock

lockfile 说明“期望安装什么”，不证明当前字节是什么，也不固定 Node 对 `exports`、`imports`、条件分支、
CJS extension/index fallback 与具体 importer 的解析结果。反过来，仅保存一张静态 import 扫描表也不完整：
计算型 `import(expr)`、`require(expr)` 与 `createRequire()` 的 specifier 只有运行时才知道。

因此 receipt 必须同时保存：

1. 完整 package graph 与每个 payload 文件 inventory；
2. package manifests 的原始字节摘要；
3. resolver profile（Node 版本、ESM/CJS mode、条件集合、规范化算法版本）；
4. 一个**有限规范化 resolution domain**，而不是尝试静态执行 JavaScript。

### 4.2 有限规范化 domain

receipt key 为：

```ts
interface ResolutionKey {
  readonly importer: string; // object-relative canonical file path
  readonly specifier: string; // canonical relative/bare/#imports/file form
  readonly mode: 'import' | 'require';
  readonly conditions: string; // canonical condition-set id
}
```

生成器从 sealed package graph 枚举有限集合：

- 每个 inventory 中可作为 JS/CJS/ESM importer 的文件；
- 每个相对目标文件的规范相对 specifier，以及 Node 支持的 extension/index canonical alias；
- 每个 package `exports` 在实际 inventory 上可具体化的 subpath/pattern；
- 每个 package `imports` 在实际 inventory 上可具体化的 `#` specifier/pattern；
- root/依赖声明的 bare package name；
- JSON/WASM/native addon 等允许格式的具体目标。

运行时计算型 specifier 先按 receipt 版本规定的算法规范化，再做**精确 key lookup**。能规范化到上述有限
domain 的动态值可用；任意 URL、非规范路径、未声明 bare package、未知 query/import attribute 或无法
具体化的 pattern 在模块求值前拒绝。禁止 lookup miss 后调用 `nextResolve()`；`nextResolve()` 只可用于
bootstrap 自己的预加载阶段，用户入口开始后必须 short-circuit。

这解决了“动态 specifier 不可能静态枚举所有字符串”的矛盾：不是枚举所有 JavaScript 值，而是枚举 sealed
inventory 上所有允许的规范解析边。若某个真实插件依赖 receipt domain 尚未支持的 Node 解析特性，应标为
`PLUGIN_MODULE_RESOLUTION_UNSUPPORTED`，不能回退默认 resolver。

### 4.3 receipt v1 closed schema

`RESOLUTION.json` 建议从独立版本 1 开始；它与 object seal v2 分开演进：

```ts
interface InstalledResolutionReceiptV1 {
  readonly version: 1;
  readonly algorithm: 'topos.installed-resolution.v1';
  readonly rootNodeId: string;
  readonly target: {
    readonly platform: string;
    readonly arch: string;
    readonly nodeVersion: string;
    readonly modulesAbi: string;
  };
  readonly conditionSets: readonly {
    readonly id: string;
    readonly mode: 'import' | 'require';
    readonly conditions: readonly string[];
  }[];
  readonly files: readonly {
    readonly path: string;
    readonly digest: string;
    readonly size: number;
    readonly executable: boolean;
    readonly format: 'module' | 'commonjs' | 'json' | 'wasm' | 'addon' | 'asset';
  }[];
  readonly packages: readonly {
    readonly nodeId: string;
    readonly name: string;
    readonly version: string;
    readonly root: string;
    readonly manifestDigest: string;
  }[];
  readonly dependencyEdges: readonly {
    readonly consumerNodeId: string;
    readonly dependencyName: string;
    readonly kind: 'dependency' | 'optional' | 'peer';
    readonly targetNodeId?: string;
    readonly omitted?: 'not-installed' | 'target-mismatch';
  }[];
  readonly resolutions: readonly {
    readonly importer: string;
    readonly specifier: string;
    readonly mode: 'import' | 'require';
    readonly conditionSetId: string;
    readonly target: string;
    readonly targetDigest: string;
    readonly format: string;
  }[];
  readonly builtins: readonly string[];
  readonly nativeAddons: readonly {
    readonly path: string;
    readonly digest: string;
    readonly platform: string;
    readonly arch: string;
    readonly modulesAbi: string;
  }[];
}
```

解析必须 fail-closed：plain record、closed keys、无原型键、无重复逻辑 key、数组稳定排序、POSIX 相对路径、
SHA-256 格式、整数 size、有限枚举、引用存在且无环外节点。JSON stringify/parse round-trip 必须保持 canonical
bytes；digest 对 canonical UTF-8 bytes 计算，不接受“解析后语义相同”的另一种文本冒充已封存 receipt。

## 五、v2 object seal 与发布顺序

### 5.1 v2 seal

```ts
interface InstalledObjectSealV2 {
  readonly version: 2;
  readonly algorithm: 'topos.installed-object.v2';
  readonly objectDigest: string;
  readonly rootPackageDigest: string;
  readonly closureDigest: string;
  readonly resolutionReceiptDigest: string;
  readonly target: {
    readonly platform: string;
    readonly arch: string;
    readonly nodeVersion: string;
    readonly modulesAbi: string;
  };
}
```

- `rootPackageDigest` 保留 A1 的插件自身 identity，供 approval/digest-change 展示；
- `closureDigest` 由全部 payload file records 的规范路径、mode、size、bytes digest 计算；
- `resolutionReceiptDigest` 绑定 `RESOLUTION.json` 的 canonical bytes；
- `objectDigest` 绑定以上三者、算法版本与 target，作为最终 object directory key；
- seal 自身不进入 objectDigest，避免自引用；未知 key、缺字段或 v1 一律不能进入 executable eligibility。

Node resolution 行为可能在 minor 版本变化；v1 receipt 先绑定 exact `nodeVersion`。后续只有在有跨版本一致性
证明后，才可放宽到 resolver ABI。native addon 额外绑定 `process.versions.modules`，不是只看 Node semver。

### 5.2 publication 与恢复

正确顺序：

1. 在 digest 专属 publication lock 内创建临时 object；
2. copy root 与每个 dependency payload；逐 package 做 source identity 前后复验；
3. 生成 receipt；重新从临时 object 读取每个 inventory byte 验证 target digest；
4. 计算 closure/receipt/object digest；确认临时目录名与 object digest 一致；
5. fsync payload、receipt、所有目录；先把 `package/`、`closure/` 与 receipt 收紧为只读；
6. no-replace publish 到 final object root；
7. 写临时 v2 seal、fsync、rename 为 `COMMITTED.json`、fsync object root 与父目录；最后收紧 object root；
8. reader 只有在 v2 seal closed-schema、receipt bytes、全部 file bytes 与四个 digest 全部一致后才返回
   executable object handle。

rename 后 seal 前崩溃时，reader仍视为不存在。下一持锁者可以对 final root 做完整 v2 重验后补 seal；任何
receipt 缺失、unknown file、digest 或 target 不符都隔离并报 `PLUGIN_OBJECT_PUBLISH_CONFLICT`。不能沿用
当前“只要 packageDigest 对就补 v1 seal”的恢复条件。

旧 v1 object 不原地增补 receipt：新 objectDigest 与目录名不同，重建后并存；未来 GC 只在无 candidate、
migration、compat、generation lease 时回收。

## 六、Node 22 执行边界的真实能力

依据 Node.js v22 官方文档：

- 同步 `module.registerHooks()` 在 v22.15.0 才加入；它能覆盖后续 ESM import、内建 CommonJS require 与
  `createRequire()`。因此项目当前 `node >=22` 不足以承诺 A2 executor；provider capability probe 必须要求
  `>=22.15.0`，不满足时 installed 为 `incompatible`，不能切回异步 hooks 或主进程 import。参见
  [Node v22.15 module 文档](https://nodejs.org/download/release/v22.15.0/docs/api/module.html)。
- hooks 必须由平台 bootstrap 经 `--import`/`--require` 在任何用户入口之前注册；注册文件不能静态 import
  用户入口，必须在 hooks 完成后 dynamic import/require。
- Node 22 permission model 从 v22.13.0 起稳定，可限制 fs、child process、worker、addon、WASI 与 inspector；
  默认不授予 child/worker/addon，fs read 只给平台 bootstrap、exact object 与显式 generation temp。参见
  [Node v22 权限模型](https://nodejs.org/download/release/latest-v22.x/docs/api/permissions.html)。
- permission model 会跟随 symlink，且已有 file descriptor 可绕过 fs permission。object 必须无 symlink；
  child 不能继承任意宿主 fd，只有明确 IPC/stdio handle。
- Node 22 permission model**不提供网络权限**。所以 A2 executor 可以证明 module/fs/child/worker/addon
  边界，不能单靠 Node 22 宣称网络沙箱。`process.getBuiltinModule()` 还能绕过 module resolve hook取得
  builtin；网络、系统调用与更强进程隔离必须由 process capability/OS sandbox 后续闭合。A2.1 的 builtin
  allowlist 只能约束正常 import/require，不得被写成完整安全证明。
- `--allow-addons` 是进程级授权，不是逐文件授权。只有 exact generation 的 receipt 含 addon、target/ABI
  匹配且 fs read 仅覆盖 exact object 时才可开启；否则不传该 flag。

因此 executor capability receipt 至少包含：Node exact version、`registerHooks` 可用、permission model 可用、
platform/arch/modules ABI，以及“网络未隔离”的部署事实。需要强网络隔离的插件在只有 Node 22 provider 时
必须 unavailable，而不是静默降级。

## 七、实施分片

### A2.1a：closed-schema codecs 与 executable eligibility（首个最小片）

**文件**

- 新增 `packages/topos-plugin-runtime/src/installed-object-format.ts`
- 新增 `packages/topos-plugin-runtime/test/installed-object-format.test.ts`
- 后续 Wire 时独占修改 `installed-staging.ts`；process WIP 未提交期间先不碰共享文件

**Red**

- v1 seal、未知字段、缺 receipt、错误 digest、绝对/反斜杠/`..` 路径、重复 resolution key、原型键、
  dangling package/file 引用均拒绝 executable eligibility；
- canonical receipt bytes 改一个空格也不能冒充 seal 绑定的 bytes；
- v2 seal 的 target 与 receipt target 不一致时拒绝。

**Green**

- 实现纯数据 parser/canonical encoder/digest verifier；不读 source、不 import 模块、不创建 provider；
- API 只返回冻结数据 DTO，不返回 path resolver、loader 或任意函数。

**Wire**

- A2.1b 把 writer/reader 接入 `installed-staging.ts` 后，只有 verifier 返回的 v2 handle 能进入 future executor；
- A2.1a 单独提交时只建立不可伪造的格式原语，明确不标记“installed closure 完成”。

**变异**

- 删除 unknown-key 检查、把 v1 当 v2、跳过 receipt bytes digest、放宽 `../`、忽略重复 key，各自必须红。

### A2.1b：package graph capture 与完整 payload inventory

**文件**

- 新增 `installed-dependency-closure.ts` 与测试；
- 独占修改 `installed-staging.ts`，把 v1 writer/reader升级为 v2；
- 不修改 Host/CLI/Core/process broker。

**Red/Wire**

- required/optional/peer、多版本嵌套依赖；source 在 graph read/copy/receipt 生成阶段变化；父
  `node_modules` sentinel；dependency 内 symlink/hardlink/device；同 digest object 的 receipt 被替换；
- `startFilesystemPluginRuntimeHost()` 仍只展示 approval-required，但 staged object 必须有可完整重验的 v2
  seal；v1 只展示、不得产生 executable handle。

**变异**

- dependency node 只按 name 去重、optional 吞掉 I/O 错误、peer 不入图、closureDigest 漏一文件、恢复时
  只看 rootPackageDigest，均必须红。

### A2.1c：有限 resolution domain 生成器

**文件**

- 新增 `installed-resolution-receipt.ts`、隔离 resolver fixture/child；
- 扩 `installed-object-format.ts` schema；
- 不接 behavior executor。

**Red/Wire**

- ESM/CJS、relative extension/index、bare、`exports`/conditional exports、`imports`、JSON/addon；
- 计算型 dynamic specifier 命中 receipt 成功，domain 外值 fail-closed；
- source/Host 父 node_modules 同名 sentinel 永不进入 receipt。

**变异**

- condition set 不进 key、CJS 与 ESM 共用错误 edge、pattern 可逃出 inventory、lookup miss 调默认 resolver，
  均必须红。

### A2.2：generation bootstrap 与只读 executor probe

**文件**

- 新增 bootstrap、同步 hooks、executor port/provider 与 IPC contract；
- 组合根 provider 构造另片串行接入；不在 Runtime 偷建默认 Node provider。

**Red/Wire**

- Node `<22.15`、无 permission、target/ABI 不符均 incompatible；
- import/require/createRequire/dynamic import 只兑现 receipt；改 cwd/NODE_PATH/file URL/getBuiltinModule 后 fs
  越界仍被 permission 拒绝；
- 两 generation 不共享 pid/cache/lease；主进程 sentinel 始终为零。

**变异**

- async hooks 代替 sync hooks、允许 lookup fallback、继承 NODE_PATH、放宽 fs root、无 addon receipt 仍传
  `--allow-addons`，均必须红。

## 八、A2.1 的完成判据

只有以下事实全部成立，才能说 dependency closure/seal 已闭合：

- object v2 digest 覆盖 root、全部 dependency payload、mode、receipt bytes 与 target；
- required/optional/peer 的每条实际 runtime 边都有明确记录，父/全局/workspace fallback 为零；
- ESM/CJS/createRequire/dynamic import 在有限规范 domain 中行为一致，miss 在求值前拒绝；
- v1 seal 永远不能进入 executable eligibility；v2 reader 每次打开都复验 seal/receipt/inventory；
- object 无 symlink/hardlink/unknown file，publication crash recovery 不会补一个只验证 root 的假 v2 seal；
- Node provider capability 不足时 installed 为 incompatible，主进程 import 与异步-hook 降级均为零；
- public catalog 不出现 receipt 绝对路径、source path、loader、resolver token 或 executable handle；
- 至少完成 Host 与 CLI 各一条真实 provider Wire 后，才可把 future approval 接到 executor。

在这些条件完成前，installed 的唯一正确运行时状态仍是 `approval-required`/`unavailable`，A2.0 的
`PLUGIN_INSTALLED_EXECUTOR_UNAVAILABLE` 不能删除。
