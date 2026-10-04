# Installed 插件生命周期：安全下一切片诊断与重设计

> 诊断基线：`feat/unified-plugin-boundary` / `6e01d903`，工作树同时包含尚未提交的
> activation P1 改动，2026-10-04。
>
> 本文只给出根因、边界与后续切片设计；不修改生产代码、`tasks.md` 或
> `migration-ledger.md`，也不把任何待实施事项写成完成事实。

## 结论

上一版 installed lifecycle 切片应当撤回。问题不是少补一次摘要比较、一次后台刷新或一段
逆拓扑循环，而是它把五个本来必须属于同一条权威事务的阶段拆散了：

```text
可变安装目录
  → 不可变内容寻址 staging
  → 精确摘要授信
  → 迁移与依赖裁决
  → generation activation
  → Host / CLI 的 run、background 与 catalog 快照
```

当前代码没有一个对象同时拥有这条链。`discoverInstalledPlugins()` 在可变路径上计算摘要后，把
`load()`、`loadMigration()` 和 `loadExpertPackageMigration()` 都闭包到原目录；
`startPluginRuntimeHost()` 又在授信之前把 `loadMigration` 暴露给 `beforeActivation`，并从启动时
`initialState`/`initialVerdict` 构造 catalog。动态 `setEnabledPluginIds()` 只修改进程内 activation，
Host/CLI 的启用集合、运行物化和后台服务则各自再算一次。持久状态若由两个进程整文档覆盖，即使每次
`write()` 都原子，也仍然会丢更新。

因此安全的下一步不是复活上一版大切片，而是建立一个**以不可变候选为输入、以持久 revision 为
并发边界、以实时 snapshot 为唯一读面**的 lifecycle coordinator。它必须先于任何 installed 入口执行，
并成为 approve、enable、disable、revoke、remove、migration、依赖传播、Host/CLI 动态消费与失败
verdict 的唯一所有者。

## 一、终审 finding 与当前代码的证据链

### 1. 未授信候选可以先执行 migration

`packages/topos-plugin-runtime/src/host-runtime.ts#discoveredCatalogOf` 把
`candidate.loadMigration` 放进 `PluginRuntimeCatalogEntry`，随后
`startPluginRuntimeHost()` 在任何 installed 授信判定之前调用 `beforeActivation()`。Host 与 CLI 的
`beforeActivation` 都立即把这份 catalog 交给 `runPluginMigrations()`。

`runPluginMigrations()` 虽然当前缺省只选择 bundled，并留了 `allowInstalled` 回调，但这只是调用方纪律：
类型和调用顺序已经允许一行配置把未授信 installed 模块动态 import。更严重的是
`registerStaticExpertPackageMigrations()` 对全部 `selection.candidates` 注册延迟 loader；它同样没有把
“可发现”与“可执行”做成类型边界。

**根因**：catalog 同时承担静态展示 DTO 和可执行 capability；`beforeActivation` 又位于 trust gate
之前。只在 `runPluginMigrations()` 再加一个布尔判断不是根除，因为任何新的 migration/compat 消费者
仍能拿到 loader。

### 2. 安装目录摘要与实际 import 字节不是同一份对象

`packages/topos-plugin-runtime/src/installed-discovery.ts#readCandidate` 先对 `packageRoot` 做
`pluginPackageDigest()`，但 `load()`/`loadMigration()` 在以后才从同一个可变目录 import。摘要完成到
动态 import 之间，安装器、同步软件或另一个进程都可以替换入口或依赖；批准的是 A，执行的可能是 B。

**根因**：digest 只是一次观察结果，没有成为候选的物理身份。内容寻址如果只存在于账本字段而不改变
import 根，仍然没有消除 TOCTOU。

### 3. 持久 lifecycle 没有跨进程线性化点

`DocStore.write()` 的契约明确是原子、整文档、last-write-wins，不提供 CAS；安全的读改写必须使用可选
`runExclusive()`。进程内 Promise 队列只能串行同一个对象，不能阻止 daemon 与 CLI 同时读取 revision N，
再分别把 N+1 整文档覆盖到盘上。

即使每次写前加 `runExclusive()`，活着的 daemon 也不会自动知道 CLI 已经改盘。若没有 writer ownership、
通知或重读边界，daemon 仍会继续用旧 activation/background 集合。

**根因**：把“原子落盘”“跨进程互斥”“活运行时已收敛到新 revision”误当成一件事。它们是三个不同
承诺，管理命令只有在三个都完成后才能返回成功。

### 4. Host 与 CLI 没有消费 runtime 的真实 active snapshot

- Host 的 `enabled-plugin-set.ts` 仍从 capability 偏好再推 plugin id；重启时的 bundled-only 同步可以把
  restored installed 偏好覆盖成 false。
- `plugin-run-preparation.ts`、`run-wiring.ts`、`plugin-command-rpc.ts` 仍各自取一份启用集合，而不是
  固定同一个 lifecycle revision/generation snapshot。
- CLI 的 `enabledCliPluginIds()` 又从环境门闩和 registry 重新计算一次。
- `plugin-background-services.ts#BackgroundServiceController` 在构造时冻结 `records`；动态激活后来加入
  registry 的 background contribution 根本不在这张表里，传一个新 id 集合也启动不了它。

**根因**：runtime 暴露的是“改 activation 的命令”，不是“可被所有消费者原子读取的当前世界”。每个
消费者只好自己重算，最终必然漂移。

### 5. required 依赖停用没有完整的反向传播语义

当前 `RuntimeActivationControl.#switch()` 虽按拓扑逆序遍历，但目标集合来自
`requiredPluginDependencyClosure()` 的正向过滤。它没有把 revoke/remove/provider failure 明确定义为
“先让全部 required consumers 同步失效，再按逆拓扑等待关闭”的事务；optional consumer 在 provider
变化后是否需要重建也没有统一裁决。

**根因**：只有“期望哪些 id 开启”的集合运算，没有一份从旧 snapshot 到新 snapshot 的 transition
plan。没有 plan 就说不清谁先失效、谁先 dispose、失败后最终 verdict 是什么。

### 6. 动态失败会退回启动时 verdict

`catalogOf()` 把 `initialState`/`initialVerdict` 闭包进 getter；`RuntimeActivationControl.#enable()` 动态
load/activate 失败时直接抛出，没有先把失败写入权威状态表。调用方随后再读 catalog，可能仍看到
`disabled` 或旧 outcome，而不是这次真实的 `failed`。

**根因**：catalog entry 是启动时对象加 getter 补丁，不是 lifecycle state machine 的版本化投影。

### 7. approve 与 enable 仍需保持两步

`kernel-dual-track.md` 与 `activation-p1.md` 已裁决：installed 的批准只说明“允许这份精确摘要运行受限
入口”，不代表用户要求它立即贡献行为。新摘要第一次批准后必须进入 `disabled`；只有显式 enable 才能
执行行为 activation。旧 trust record、旧 enabled 偏好和 manifest 的 `defaultEnabled` 都不能替用户
合并这两步。

## 二、安全不变量

后续实现必须先把下面不变量写成 Red；任何接口形状都可以调整，但语义不能退。

1. **信任前置**：installed 包在 exact digest 获批前，任何属于该包的 JS 都不得执行。范围包括 behavior
   entry、migration、expert-package migration、compat、background、surface 构建辅助入口；“只迁移不
   行为”不是授信豁免。
2. **批准对象就是执行对象**：账本批准的是不可变 staged object 的 digest；所有 import、资源读取和
   migration 都只能从该 object root 解析，不能再回到 mutable install root。
3. **approve 不 enable**：approve 无条件把 `desiredEnabled` 置为 false；摘要变化同样清空旧批准与启用
   意图，回到 `approval-required`。
4. **一份持久意图，一份运行 verdict**：持久文档只保存批准、用户启用意图、revision 和未完成管理
   operation；`active/failed/degraded/draining` 是 coordinator 根据当前进程事实派生的运行 verdict，不能
   由 App、Host 或 CLI 另算。
5. **管理成功包含行为收敛**：enable/disable/revoke/remove 只有在持久 mutation 通过 CAS、activation
   transition 完成、后台/run 新快照发布后才返回成功；只把 JSON 写盘不算成功。revoke/remove 可在
   recovery hold 仍阻止物理 GC 时成功，但响应必须明确 `recovery-held`，绝不能声称字节已删除。
6. **同一 revision 的消费者一致**：一次 run 固定 `{revision, plugin generations}`；工具、prompt、命令、
   专家、run attachment 与 data scope 全部从这份 snapshot 物化。下一轮可见新 revision，进行中的一轮
   不得半新半旧。
7. **先失效、后等待**：disable/revoke/remove 或依赖失效时，先同步让受影响 generation 的 scope/slot/
   platform lease 全部 fail-closed，再按 required 依赖逆拓扑关闭；任何 disposer 都不能拖延其他句柄失效。
8. **失败不可回退成旧状态**：每次 transition 都产出新 snapshot；load/activate/migrate/drain/remove
   失败必须留下当前 code/reason，不能回落到启动时 `initialVerdict`。
9. **不安全后端明确降级**：没有跨进程 writer lease/`runExclusive` 的部署不得开放 installed lifecycle
   mutation 或 migration；不能静默退回进程内队列。bundled 只读启动可继续，但 installed 保持不可执行。

## 三、目标对象与状态机

### 3.1 catalog 与 executable channel 从第一片起物理分开

```text
ObservedInstalledPackage
  静态 manifest + mutable source path + observed source digest
  无 load/loadMigration/compat 函数

StagedPluginObject
  manifest + digest + runtime-owned content-addressed root
  仍无公开 loader；可展示、可请求批准

TrustedExecutableCandidate
  staged object + approval proof + generation factory
  loader 只在 coordinator 内部可见
```

`PluginRuntimeCatalogEntry` 退回纯数据投影，删除 `loadMigration`。`runPluginMigrations()`、
`registerStaticExpertPackageMigrations()` 和 behavior activation 只接受
`TrustedExecutableCandidate`，不能接受 catalog row，也不再保留 `allowInstalled` 这种调用方布尔逃生口。

这条分离必须在切片 A 完成，不能等 ledger 或动态 activation。A 需要同时保留 bundled 的现有生产行为，
因此 loader 不能简单从 catalog 删除后再由调用方取回；应由 loader 返回两个不相互可转换的通道：

```text
public PluginCatalogSnapshotEntry[]             # 纯 JSON 数据，只供展示、状态与管理
private TrustedExecutableCandidate[]            # 只交 lifecycle coordinator / activation pipeline
```

bundled 候选经过 `StagedPluginObject → TrustedExecutableCandidate`，approval proof 来自发行 catalog policy；
installed 在 A 只进入 public catalog，私有 executable channel 中必须为零。B 以后才可由 exact approval proof
提升 installed staged object。不得在 catalog row 上藏 symbol、闭包、WeakMap key 或“内部字段”恢复 loader；
任何能从 public catalog 反查可执行入口的 API 都会复活同一个越权面。

### 3.2 不可变内容寻址 staging

staging 协议与协调器属于 `@topos/plugin-runtime` 的私有 Node 边界，但具体文件系统/进程 provider 必须由
两个组合根分别构造并注入。它不是 `@topos/core` 的新 seam：不得调用 `defineService`，core 不感知 object
store、Node bootstrap 或 generation executor。runtime 私有端口至少分开表达 object publication 与受控
generation execution；Host/CLI 只看构造参数类型，不得把端口重新导出为插件 API：

```ts
interface PluginObjectStagingPort {
  stage(observed: ObservedInstalledPackage): Promise<StagedPluginObject>;
}

interface PluginGenerationExecutorPort {
  open(candidate: TrustedExecutableCandidate): Promise<GenerationProcess>;
}
```

`@topos/host` 与 `@topos/cli` 的组合根各自调用 Node provider factory，传入安装根、runtime-owned object
root、bootstrap 路径与平台能力，再把端口实例交给 runtime coordinator。共享 provider 实现可以住在
`@topos/plugin-runtime/node` 的非公开实现入口，但“构造具体实现”必须发生在两个组合根；runtime 不得
自行读取进程全局路径后偷偷 `new` provider。数据流如下：

```text
<home>/plugins/<directory>                         # 可变、不可执行
  → 逐文件复制；拒绝 symlink、socket、device、FIFO 与硬链接别名
  → 临时目录 objects/.staging-<uuid>
  → 对临时目录按规范算法重算完整摘要
  → objects/sha256/<digest>/                       # 原子 publish、只读、不可就地更新
  → candidate.packageRoot 永远指向 object root
```

必须满足：

- source 摘要只用于发现变化；批准摘要取 staged object 的复验结果；两者不一致时报告
  `PLUGIN_SOURCE_CHANGED_DURING_STAGE`，不产生候选；
- 同 digest 已存在时逐字节/摘要复验后复用，绝不覆盖；冲突对象隔离并 fail-closed；
- 最终目录先完整写入、fsync 后再 rename；staging 崩溃残留不进入发现结果；
- object root 不含指向 source 的 symlink/hardlink，入口与相对依赖解析不得越出 root；
- staging 必须封存**完整可解析依赖闭包**，不是只复制插件自己的目录。bare specifier 只能解析到该 object
  内被封存且进入总 digest 的依赖；`package.json#imports`、依赖包的 `exports`/conditional exports、动态
  `import()` 与 CommonJS `require()` 都经过同一受限 resolver，任何解析到 object root 外的结果在模块
  求值前拒绝；
- 禁止 Node 缺包时沿 object 的父目录继续寻找 `node_modules`。`NODE_PATH`、工作区根、Host/CLI 自己的
  `node_modules` 与全局安装目录都不属于插件 dependency closure；只允许显式列出的 `node:` builtin 和
  staged resolution map；
- `.node` 原生 addon 必须作为 dependency closure 的普通摘要成员封存，并在执行前对目标平台、CPU、
  Node ABI 与 catalog 声明做校验。addon 从父 `node_modules` 命中、运行时下载或摘要后替换一律
  `incompatible`/fail-closed；
- staging 产出带条件集的 resolution receipt：至少绑定 importer、specifier、ESM/CJS 模式、当前
  exports/imports conditions、解析目标相对路径与文件摘要。loader 只兑现 receipt；未登记的运行时动态
  bare specifier 不得退回 Node 缺省解析；
- load 前再校验 object identity/封存标记；加载后该 generation 持有 object lease；remove 只删安装引用，
  object 在 migration/compat/activation lease 全部释放前不得 GC；
- 新内容永远生成新 digest 目录，禁止“在旧 digest 目录里升级”。

object publish 本身也必须有跨进程线性化点。不能把“临时目录算完摘要后 `rename()`”当 CAS：POSIX rename
可覆盖目标，Windows 又可能给出不同失败语义。每个 digest 使用跨进程 publication lock；锁内若目标不
存在，才把完整临时树发布到最终路径，并在目录与父目录 fsync 后写入/发布不可变 `COMMITTED` seal。
读者只接受 seal、目录摘要和 resolution receipt 三者一致的对象。目标已存在时只复验复用，绝不覆盖。
崩溃若发生在 final rename 与 seal 之间，目录保持不可见；下一位持锁者只能校验后补 seal，或隔离后从源
重建，不能把半成品当命中。不同进程的 stale staging 清理同样必须在 publication lock 下进行，且不得
删除仍有 generation/migration/compat lease 的 object。

#### 选定的强制加载边界：每 generation 独立子进程

仅靠 resolution receipt 不能强制 Node 遵守它；因此本 change 选定一个可实施的执行边界，不再把 loader
留成抽象目标：

1. 主进程只 spawn 平台自有 bootstrap，不 import installed 模块。bootstrap 用 `--import` 在用户入口前
   安装同步 `node:module` resolve/load hooks；同步 hooks 同时覆盖 ESM import、CommonJS require 和
   `createRequire()`。异步 `import()` 与计算型 specifier 也必须经过同一 resolve hook。
2. 子进程以 staged object 为 cwd，清空 `NODE_PATH` 与会改变 resolution conditions 的环境变量；Node 文件
   权限只允许读取平台 bootstrap、该 exact object 与显式临时目录。即使插件通过
   `process.getBuiltinModule()` 取得原生 `module/fs`、改 cwd 或自己构造 `file:` URL，读取 object 外路径仍由
   进程权限层拒绝，不能只依赖可被插件覆盖的 JS hook。
3. hook 只兑现 seal 中的 importer/specifier/mode/conditions→target mapping；`node:` builtin 使用独立最小
   allowlist。未登记的 bare/dynamic specifier、父 `node_modules` 命中和 object 外 file URL 一律在 load
   前拒绝。运行 Node 不支持所需同步 hooks 或权限模型时，installed 为 `incompatible`，不回退主进程。
4. native addon 缺省不传 addon 权限；只有 manifest 声明、seal 含目标文件摘要、平台/CPU/Node ABI 匹配
   时才给该 generation 子进程 addon 权限。addon 仍只能从 exact object 读取，禁止运行时下载或父目录
   解析。
5. registrar 不跨进程传任意函数/对象。子进程发送 `{kind,id,handlerIds,metadata}`，主进程按既有
   contribution kind 建立窄 RPC proxy；tool/control/lifecycle/background 等调用通过 schema 化消息回到
   handler。平台能力也只通过 node-api 已声明端口反向 RPC，不暴露主进程 service locator。
6. 每个 generation 独占 pid、module cache、loader policy、IPC namespace 与 staged-object lease。并发旧/
   新 generation 不共享 require cache 或 native addon 实例。drain 先原子吊销主进程所有 proxy/lease，再
   请求子进程逆序 dispose；deadline 后强制 terminate，并等待 exit 后才释放 object lease。卸载/GC 绝不
   以“IPC 已断”冒充进程和 addon 已退出。

上述 bootstrap、loader hook、权限参数与 RPC transport 是 `PluginGenerationExecutorPort` 的 Node provider
实现细节；runtime coordinator 只依赖私有端口和结构化结果。Host/CLI 不接收 executable candidate，也不
能直接调用 provider 的 `open()`：候选始终封闭在 runtime 内，组合根只负责构造并注入 provider。这个
边界同时满足“接缝只在组合根具体化”和“不把插件生命周期塞进 core 十个正式 seam”。

这比 worker thread 成本更高，但 native addon、CJS 全局 cache 与强制卸载都有明确 OS 进程边界；当前
同进程任意 contribution value 需要显式 RPC 化，不能假装 worker/loader hook 自动解决不可序列化闭包。

这里的威胁模型是消除安装器、同步程序、插件自身的 Node 解析旁路和并发进程造成的 TOCTOU；受控子
进程提供模块缓存、权限与卸载隔离，但不声称抵御已经取得宿主同一 OS 账户、可篡改 runtime-owned object
root 或调试其他进程的攻击者。若要覆盖该威胁，需要独立账户、只读挂载或 OS sandbox，不能靠 Node
permission 与多算一次 SHA-256 宣称解决。

### 3.3 持久 lifecycle ledger 与 CAS

权威文档应只保存跨重启必须保留的用户事实，例如：

```ts
interface InstalledPluginLifecycleDoc {
  readonly version: 1;
  readonly revision: number;
  readonly plugins: Readonly<
    Record<
      string,
      {
        readonly approvedDigest?: string;
        readonly desiredEnabled: boolean;
        readonly pendingOperation?: {
          readonly id: string;
          readonly kind: 'remove';
          readonly digest: string;
        };
      }
    >
  >;
}
```

字段名不是最终 API；承重语义是：

- 每个 mutation 带 `expectedRevision`；approve/remove 还必须带 UI 看到的 `expectedDigest`；
- coordinator 在同一个跨进程排他区内重新读取最新文档、校验 revision/digest、派生下一份完整文档并
  `revision + 1`；不匹配返回 `PLUGIN_LIFECYCLE_CONFLICT` 和最新 snapshot，绝不 last-write-wins；
- 本地实现必须使用 `DocStore.runExclusive(lifecycleKey, ...)` 或更强的 writer lease。后端没有此能力时
  mutation fail-closed；
- 活 daemon 持有该 home 的 lifecycle writer ownership。CLI 管理命令必须通过 daemon RPC；daemon
  不存在时，CLI 才能取得同一 writer lease，完成 mutation + 本地 reconcile 后释放。这样不存在“CLI
  写成功但 daemon 永远不知道”的合法路径；
- daemon 启动必须先取得 writer ownership，再读 ledger 并 activate，最后才发布 ready；offline CLI 与
  daemon 启动竞争时，后取得 lease 的一方必然读取前一方的新 revision；
- App/CLI 的 stale 操作不能靠最后写赢。成功响应携带 committed revision 与已收敛 runtime snapshot。

仅有短时 `runExclusive()` 而没有活 daemon 的 writer ownership仍不够：它只能避免写写交错，不能阻止
另一个活进程继续使用旧内存状态。若实现阶段不愿引入 writer ownership，就必须删掉“daemon 存活时
CLI 可离线直写”这一能力，不能保留一个已知不一致的折中。

### 3.4 唯一运行 snapshot

`PluginRuntimeHost` 不再暴露启动时常量 `catalog` 加 getter，而应提供不可变快照：

```ts
interface PluginRuntimeSnapshot {
  readonly revision: number;
  readonly entries: readonly PluginCatalogEntry[];
  readonly activePluginIds: ReadonlySet<string>;
  readonly generations: ReadonlyMap<string, PluginIdentity>;
}
```

coordinator 内部维护每个插件的当前 verdict；任何 transition 成功或失败都原子替换 snapshot。catalog RPC、
Host run、后台控制器和 CLI run 只能读 snapshot，不能从 capability 偏好、manifest default、registry
内容重新推导“谁启用了”。registry 是 snapshot 对应 generation 的贡献载体，不是状态真相源。

建议状态转换：

```text
staged + no exact approval
  → approval-required

approve(exact digest)
  → disabled                  # desiredEnabled 强制 false

enable
  → migration-pending | unavailable | activating
  → active | degraded | failed

active/degraded + disable
  → draining
  → disabled | disabled-with-leaks

revoke
  → synchronously invalidate + draining dependents and self
  → behavior approval revoked # desiredEnabled=false；migration/compat recovery hold 仍在
  → approval-required

remove
  → durable remove intent
  → synchronously invalidate + draining dependents and self
  → logical removed / source reference detached
  → staged object recovery-held
  → physical GC only after migration/compat release proof
```

迁移是信任后的受限入口、行为 activation 的前置条件。批准但 disabled 的插件 MAY 运行已声明 migration，
这正是“迁移不受 enabled 控制”的既有裁决；但它仍必须满足 exact approval、staged object、migration
target 声明、跨进程 migration lock 与 receipt 条件。缺必需源为 `migration-pending`，模块执行/计划校验/
CAS 失败为 `failed`，两者都不得继续 behavior activation。

行为 approval 与 recovery hold 是两种不同权力。revoke/remove 必须立即撤销 behavior 权力、使 generation
与全部代理 fail-closed 并开始 drain，绝不能等待 migration/compat。coordinator 在清 behavior approval 的
同一持久事务里为 exact staged digest 写 recovery hold；该 hold 只允许 C/H 的受限 migration/compat
executor 读对应 object，不能 activate tool/control/background/surface。migration/compat 未完成只阻止物理
删除和 GC，不阻止安全撤权。migration 完成或受限恢复包验证成功可释放 migration hold；声明 compat 的
object 在 H 完成所需 materialization receipts 之前使用非过期 permanent hold，不能按当前 session refcount
或“插件已卸载”回收。

### 3.5 依赖 transition plan

不要继续用一枚“closure”同时解释启用和停用。每次 reconcile 先从**全部 staged manifests**和持久意图
计算显式 plan：

1. `targetRunnable`：exact trusted、desired enabled、迁移完成、平台/配置满足，且 required dependencies
   也在 target 中；
2. `affectedDependents`：从被 disable/revoke/remove/fail 的 provider 沿 required 反向边求传递闭包；
3. 同步把 `affectedDependents ∪ providers` 的 generation 标为 draining，使全部 lease 立即失效；
4. 按依赖逆拓扑关闭 consumer → provider，同插件资源再按逆注册顺序；
5. 按正拓扑激活 provider → consumer；任一 required provider 失败，其 consumers 记
   `PLUGIN_DEPENDENCY_UNAVAILABLE` 且不执行入口；
6. optional provider 消失时 consumer 至少进入 degraded；若 activation/slot/materialization 捕获过 provider
   句柄，则 consumer 必须完整重激活，不能只改一行状态文字。

依赖重新可用时可以按仍然存在的 `desiredEnabled` 重新尝试 consumer，但必须创建新 generation、完整跑
activation 事务；不得把旧 activation 对象改回 active。

### 3.6 Host 与 CLI 的真实消费

Host：

- 启动时从 ledger + deployment policy 构造一次 snapshot；禁止用 bundled capability 同步覆盖 installed
  `desiredEnabled`；旧 `capabilities/disabled.json` 只能经一次迁移生成意图，之后不再参与运行判定；
- `plugin.list` 每次投影 `runtime.snapshot()`，不缓存启动时 catalog 数组；所有管理 RPC 走 coordinator；
- `enabled-plugin-set.ts` 的最终职责应消失或退化为旧偏好迁移，run preparation、run wiring、prompt、command
  全部使用同一份 pinned snapshot；
- background controller 不得在构造时冻结 `ServiceRecord[]`。每次 snapshot 发布后，从当前 registry 按
  `{pluginId,generation,contributionId}` 做 diff：先按逆拓扑 stop 已移除项，再按正拓扑 start 新项；
- 动态 enable 的成功响应必须晚于 background reconcile；动态 disable 则先使 generation 失效，再等待
  background/data scopes/run attachments 的 deadline 内关闭；
- 已开始的 run 保留它的 snapshot 身份，但 lease 在 drain 时立即 fail-closed；新 run 只能取最新 snapshot。

CLI：

- 启动 activation 与每次 run 的物化使用同一个 runtime snapshot；删除
  `enabledCliPluginIds()` 对 registry/environment 的二次筛选；环境门闩只在 coordinator 计算 deployment
  intent 时解释一次；
- 一次性 CLI 在运行开始固定 snapshot，finally 逆序关闭；持续 REPL/connect 在每个新 run 边界检查
  lifecycle revision 并 reconcile，不能在同一 run 中热换 contribution；
- CLI 管理命令在 daemon 存活时调用 daemon 的通用 lifecycle RPC；offline 模式必须先取得 writer lease，
  在返回前完成本地 reconcile。CLI 不得只写 ledger 后退出；
- Host 与 CLI 对同一 home、catalog、ledger revision 必须得到相同 trust/dependency verdict。部署 profile
  可以决定“请求启用谁”，但不能改变 exact approval 或摘要身份。

## 四、分切片实施顺序

以下八片严格串行。每片都先 Red，再最小 Green、Refactor、Wire；每片单独可评审和回滚。上一片没有
完成 Wire 与变异，不进入下一片。

| 切片 | 只依赖               | 该片合并后的独立 Green 边界                                                   |
| ---- | -------------------- | ----------------------------------------------------------------------------- |
| A    | 稳定的 activation P1 | bundled 仍从私有 executable channel 正常运行；installed 只可展示、绝不执行    |
| B    | A                    | bundled 通过 immutable snapshot 运行；installed 可安全 approve 但仍 disabled  |
| C    | B                    | 已批准 installed 可幂等完成受限 migration；未完成者阻断，行为仍不激活         |
| D    | C                    | installed behavior 完整 enable/disable/revoke/remove；依赖与失败 verdict 闭合 |
| E    | D                    | Host 只走统一 runtime，旧 kernel 新行为明确不可执行；历史缺 compat 时明确阻断 |
| F    | E                    | CLI 与 Host 同轨且双进程收敛；两个组合根都不再执行 kernel 新行为              |
| G    | F                    | App/资源只走统一 catalog/staged object，旧管理与同 realm 资源面删除           |
| H    | G                    | 历史 compat 恢复后物理删除 core/kernel 旧协议；fresh 与历史两条纵切同时 Green |

任何一片若必须靠下一片的代码才能让当前生产回归通过，说明切片边界仍错，应继续拆分或调整顺序，不能
以“后面会补”合并红色中间态。

### 切片 A：不可变 staged candidate，installed 仍不执行

**范围**

- 把 installed discovery 拆成纯观察与 staging；新增 runtime-owned content-addressed object store。
- catalog row 只保留静态数据，移除全部 loader；同时建立不公开的 bundled trusted executable channel，
  保持现有 bundled 生产贡献正常激活。A 自己必须 Green，不能靠 B 把 bundled loader 补回来。
- bundled loader 也输出同一 staged identity；现有发行 catalog object root 可复用，但必须复验。installed
  不得进入私有 executable channel。
- A 当片物理删除组合根可调用的 `beforeActivation` 和 static expert migration 注册入口。bundled migration
  作为 runtime 内部封闭 phase，只由 runtime 在私有 trusted executable channel 上枚举、加载与执行；Host/
  CLI 从签名上拿不到 candidate、loader、migration callback 或 executable channel。
- 在迁移数据侧，两个组合根只注入现有通用 `DocStore` 以及非可执行的 migration-source 读取端口；后者
  只返回带 version/selector/CAS token 的结构化数据，不能返回模块路径、函数或 registrar。A 的 bundled
  migration 先使用 runtime 内部 bundled-only adapter，C 再把它扩成 exact-approved installed 共用的
  coordinator。
- staging 固定完整 dependency closure 与 resolution receipt，受限 loader 同时约束 ESM/CJS、bare
  specifier、`imports`/`exports`、动态 import/require、native addon 和父 `node_modules` 回退。
- object publish 使用按 digest 的跨进程 publication lock + committed seal，不把 rename 当 no-replace CAS。
- 选定 installed 的实际加载边界：**每个 plugin generation 一个受控 Node 子进程**。平台 bootstrap 在用户
  入口之前安装同步 Node loader hooks，启用文件系统/原生 addon 权限策略，并通过按 contribution kind
  定义的 RPC proxy 与主进程 registry 交互；不允许主进程再对 installed entry 调原生 `import()`。
- object staging 与受控 executor 的端口/协调只定义在 runtime 私有 Node 边界；Host/CLI 组合根分别构造
  具体 Node provider 并注入，不新增 core seam，也不允许 runtime 偷建默认 provider。
- 此片末尾 installed 一律 `approval-required`，没有 approve/enable，故不会执行任何入口。

**Red**

- 摘要完成后替换 source 入口，再调用任何公开 API，sentinel 仍为零；候选要么执行已 staged 的旧字节，
  要么以 `PLUGIN_SOURCE_CHANGED_DURING_STAGE` 被拒，不能执行新字节。
- source 在复制中变化、含 symlink/hardlink/越界依赖、已有同 digest object 内容不符时均 fail-closed。
- 删除/修改 source 后，已 staged candidate 的 manifest、entry 与资源仍来自同一 object digest。
- ESM 与 CJS fixture 分别从 bare specifier、`#imports`、conditional `exports` 和计算出的动态 specifier 尝试
  命中只存在于父 `node_modules` 的 sentinel 包；全部必须在 sentinel 求值前拒绝。
- staged closure 内的同名依赖成功加载；把 resolution receipt 的 target 改到 object 外时拒绝，证明不是
  “一律禁 bare import”的假实现。
- `.node` addon 只存在于父 `node_modules`、ABI/platform 不匹配、摘要后替换时均不调用加载器；正确平台
  且已封存的 addon 作为对照组可解析。
- 两个真实 child process 同时发布同 digest，最终只有一个 committed object，另一个只复验复用；分别在
  copy、rename 后 seal 前、seal 后 fsync 前杀死发布者，读者都不得观察半对象，重启能确定性恢复/隔离。
- Host bundled migration 纵切：Host 组合根只注入真实 `DocStore`、结构化 migration-source port 与其构造
  的 Node providers；runtime 内部 bundled migration sentinel 正常转换 fixture，同 catalog 的 installed
  migration sentinel 执行次数严格为零，Host 侧没有任何 API 能取得 executable candidate/channel。
- CLI bundled migration 纵切：离线 CLI 使用自己的 provider 实例与同类非可执行存储端口，bundled expert-
  package migration 正常转换 fixture；installed 同名 loader 不进入注册表，CLI 也不接收 migration callback。
- Host/CLI 构造参数若重新加入 `beforeActivation`、executable channel 或 loader callback，类型/架构门禁立即
  变红；migration-source port 返回路径/函数的 fixture 也必须在 runtime 执行前拒绝。
- 受控子进程纵切同时覆盖 ESM `import()`、CJS `require()`、`createRequire()` 与计算型 dynamic import；四条
  路径只能命中 sealed resolution map。入口尝试经 `process.getBuiltinModule('module')`、修改 `NODE_PATH`
  或切换 cwd 绕回父 `node_modules` 时，文件系统权限策略仍在模块求值前拒绝。
- 并发打开同插件两个 generation 时，二者拥有不同 pid、module cache、loader policy 与 IPC namespace；
  generation-1 关闭先让全部主进程 proxy 抛 `SCOPE_EXPIRED`，再发送 dispose、等待 deadline、强制终止并
  await exit。generation-2 不受影响；generation-1 的 native addon 随进程退出，不留可调用句柄。

**Wire**

- `startFilesystemPluginRuntimeHost()` 的 installed 路径真实经过 object store；对 `packageRoot` 的断言必须
  指向 object root，不是 `<home>/plugins`。
- 旧 `discoverInstalledPlugins()` 不再返回可调用 `load*` 的对象。
- bundled synthetic 插件仍经**私有** trusted executable channel 激活；平台 public catalog 序列化后不含
  函数、入口绝对路径或可反查 loader 的 token。
- Host 与 CLI 的真实启动纵切都由各自组合根构造 object-staging/generation-executor provider，但只向
  runtime 注入端口；两个 bundled migration Wire 均通过 runtime 内部 phase，源码扫描确认
  `beforeActivation`、组合根 executable candidate/channel 与 migration callback 参数为零。
- installed generation executor 的生产路径只允许 `spawn` 受控 bootstrap；源码边界禁止
  `importPluginModule(installedPath)`。子进程启动前探测 Node 是否支持所需 loader hook、fs permission 与
  addon permission；能力不全时 installed 标为 incompatible，不降级到主进程 import。

**变异**

1. 把 behavior entry 改回 source path：TOCTOU 纵切精确变红。
2. 跳过 copied digest 复验：copy-race 用例变红。
3. 允许 symlink 或覆盖既有 object：路径/不可变性用例变红。
4. 受限 resolver 退回 Node 默认父目录查找：parent `node_modules` sentinel 用例变红。
5. 不把 conditional exports/imports resolution receipt 纳入 seal：条件分支篡改用例变红。
6. native addon 不进闭包摘要/ABI 校验：addon 用例变红。
7. 去掉 publication lock 或让无 seal 目录可见：双进程/kill-point 用例变红。
8. runtime 内部 bundled migration adapter 改吃 public catalog/installed channel，或把 executable channel/
   migration callback 暴露给 Host/CLI：两条组合根 bundled/installed 对照纵切与架构门禁变红。
9. 子进程改回主进程 import，或 loader 只拦 ESM 不拦 `require/createRequire`：四路径解析纵切变红。
10. unload 只断 IPC 不等待进程 exit，或两个 generation 复用 worker/cache：并发 generation/addon 用例变红。

**主要文件**

- `packages/topos-plugin-runtime/src/installed-discovery.ts`
- 新增 `installed-staging.ts`/`staged-candidate.ts`（最终名称以实现为准）
- 新增 generation child bootstrap、受限 resolver/permission policy 与 contribution RPC proxy；协议只按已有
  contribution kind 扩展，不传任意 service locator
- `bundled-loader.ts`、`candidate-pipeline.ts`、`filesystem-host.ts`、`host-runtime.ts`、`index.ts`
- `packages/topos-host/src/main.ts`、`packages/topos-cli/src/cli.ts` 的 provider 构造与 bundled migration Wire
- 对应 `test/installed-discovery.test.ts`、新增 staging 行为用例

### 切片 B：ledger、writer ownership、最小 snapshot 与 current verdict

**范围**

- 建立 versioned lifecycle ledger、跨进程 writer ownership 和 expected revision/digest mutation。
- 建立 `runtime.snapshot()` 与唯一 current verdict map，立即删除 catalog 的
  `initialState`/`initialVerdict` getter fallback。此片至少能稳定表达 bundled 的真实 activation outcome，
  以及 installed 的 `approval-required/disabled/unavailable`；C/D 只扩展这张 map，不能另建状态源。
- 只实现 list/approve 的 installed 持久事实；approve 后固定 `disabled`，不接 installed behavior
  activation。B 的 Host/CLI 控制面只注册 `plugin.list` 与 `plugin.approve`；enable/disable/revoke/remove 的
  handler 全部到 D 才注册，避免 B 提供不安全半实现。
- 坏文档、无锁后端、旧 trust ledger 迁移都 fail-closed；旧记录只留审计，不继承批准。

**Red**

- 两个独立进程以同一 expected revision 分别 approve 插件 A 与插件 B，精确一个提交，另一个得到
  conflict 和最新 revision；输家按新 revision 重试后文档同时保留 A/B，证明不存在整文档丢更新。B 不用
  尚未实现的 revoke 证明 CAS。
- daemon 持有 writer ownership 时，CLI 不能离线直写；RPC mutation 返回后 daemon snapshot 已是新
  revision。
- approve 精确 digest 后仍 disabled；换一个 digest 立即 approval-required 且 desired=false。
- 缺 `runExclusive`/writer lease 时 installed mutation 不可用，不退回进程队列。
- bundled activation 失败立即进入新 immutable snapshot 的 `failed + code/reason`；重复读取不会退回 manifest
  缺省态。installed approve/摘要变化也发布单调 revision 的新 snapshot。
- public catalog 每次都是 snapshot 的纯数据副本；旧引用保持旧 revision，不会因 getter 偷看 live state
  而在一次 run 中变形。
- 在 Host RPC 与 CLI 上调用 enable/disable/revoke/remove，均稳定得到 method unavailable/unsupported；不得
  注册隐藏 handler 后返回 no-op、`not-yet-active` 或只改 ledger。源码/RPC 表扫描证明四类 handler 未出现。

**Wire**

- Host 的 `plugin.list`/`plugin.approve` RPC 与 CLI 的 `plugin list`/`plugin approve` 共用同一
  coordinator/store；重启恢复相同 revision。B 不注册、不路由、不文档化其他 lifecycle mutation。
- 真实 child process 测试覆盖 daemon/CLI 竞争，不能用两个同进程对象冒充跨进程。
- 现有 bundled Host/CLI 只改读 snapshot 就保持 Green；installed 此片仍无 behavior loader，明确返回 disabled。

**变异**

1. 去掉 expectedRevision 比较：并发 child-process 用例变红。
2. 把 approve 写成 `desiredEnabled=true`：两步状态机用例变红。
3. 无锁时回退本地 Promise queue：能力缺失用例变红。
4. CLI 绕过 daemon 直接 `docs.write`：writer ownership Wire 变红。
5. 恢复启动时 catalog getter/fallback：bundled failure 与 immutable snapshot 用例变红。
6. 在 B 提前注册 enable/disable/revoke/remove 任一 handler：负向控制面清单用例变红。

**主要文件**

- 新增 `packages/topos-plugin-runtime/src/installed-lifecycle-{types,store,coordinator}.ts`
- `packages/topos-core/src/store/types.ts` 只在 writer lease 无法由既有 `runExclusive` 表达时修改；不得顺手
  把所有 DocStore 改成 CAS
- Host/CLI 的 list/approve 组合根与 RPC/CLI 入口；旧 `kernel-trust` 此片暂不删除

### 切片 C：授信后的 migration 与未来 compat 执行门

**范围**

- coordinator 从 exact-approved staged object 生成内部 `TrustedExecutableCandidate`。
- 把 migration、expert-package migration 全部改吃 trusted candidate；同时把“任何未来 compat loader 也只能
  接收 trusted candidate”钉成类型/架构门禁，但本片不实现历史 compat 执行，历史回放留给 H。
- A 已经删除 `beforeActivation(catalog)` 与组合根 migration callback；C 不再承担延期清债。C 只把 A 的
  runtime-internal bundled-only adapter 替换为统一受信 migration coordinator，使 bundled 与 exact-approved
  installed 都在 runtime 内把 trusted candidate 交给同一受控 executor。全仓生产调用继续不得出现
  `beforeActivation`，Host/CLI 也继续只注入非可执行的通用存储/migration-source 端口。
- installed migration/expert migration 使用 A 的受控子进程加载边界，但拿到比 behavior generation 更窄的
  migration RPC policy：只能读取声明 source、返回 plan/转换结果，不能注册 contribution 或取得任意平台
  能力；执行结束必须 await 子进程 exit 后释放 object lease。
- migration 文档写完整落实 design §14.2 的 source digest/version CAS、field-level patch、source receipt、
  total receipt、shared-selector barrier、secret vault receipt、app-local source 协调和跨进程锁；本片不能
  用 lifecycle 锁冒充所有目标文档的 CAS。
- 增加 durable migration journal，记录 plan digest 与每个 source/target/secret/cleanup phase；任何一步
  崩溃后按字节证据幂等恢复，不靠“再跑一次大概一样”。

**Red**

- 带顶层 sentinel 的 installed migration 在未批准、摘要 changed、approval proof 被测试夹具失效后均零
  执行；公开 revoke 到 D 才开放。
- approve 后即使 disabled 也可执行已声明 migration；执行路径只来自 staged object。
- 必需 source 缺失为 `migration-pending`；module/plan/receipt 冲突为 `failed`；二者都不 behavior activate。
- expert-package migration 同样受 exact approval gate，不能通过延迟 callback 绕开；合成 compat loader
  若尝试接收 catalog/staged-untrusted 候选，编译/架构测试必须拒绝。
- installed migration 尝试从主进程 import、请求 contribution registrar、读取未声明 source 或在返回 plan
  后保持子进程存活时均 fail-closed；bundled migration 的对照行为保持不变。
- 在 target field patch 已写、source receipt 未写，以及全部 source receipt 已写、total receipt 未写两个
  kill point 终止进程；重启后对相同 canonical bytes 补 receipt，对不同 bytes 报 conflict，不重复覆盖。
- 迁移期间另一个真实进程修改 source digest/version 或目标 selector：旧计划 CAS 失败、重读重算；禁止把
  stale snapshot last-write-wins 到整份文档。
- 两插件声明共享旧文档的不同 selector 可分别完成；selector 重叠但计划字节不等时在任何目标写之前
  `MIGRATION_SELECTOR_CONFLICT`。一个插件 total receipt 不得清除另一个 profile/plugin 尚需的字段。
- 必需 app-local source 在 App 未连接时保持 `migration-pending`；不能用缺省值完成。连接后提交的 app
  receipt 与 host journal 对账，断线/重复提交幂等。
- secret 写入先取得 vault receipt，再允许 source cleanup；在 vault write 与 receipt 之间崩溃时保留旧
  明文源，恢复时不得把 secret 或 secret bytes 写进普通 migration journal/receipt。
- cleanup 只有在全部已证明 consumer selectors 有 total receipt、保留期与目标可读性满足后执行；崩溃在
  cleanup 前后都能从 journal 判断，不会误删未迁移来源。

**Wire**

- A 已证明 Host/CLI 不再传 `beforeActivation`；C 再证明接入 installed migration 后，两个组合根的构造参数
  仍只有通用 `DocStore`、非可执行 migration-source port 与其构造的 Node providers，没有 candidate/channel/
  callback 回流。
- `runPluginMigrations()` 的公开输入不再是 `PluginRuntimeCatalogEntry[]`，catalog DTO 全仓无 `loadMigration`。
- A 的 Host/CLI bundled migration 纵切改走统一 coordinator 后继续 Green；源码扫描证明没有重新引入
  `beforeActivation` 或 static registration 接缝，而不是改名或包一层。
- 以真实本地 DocStore、两个 child process、可杀死的 migration fixture 覆盖 journal 恢复；只 mock
  `docs.write()` 不算 Wire。

**变异**

1. migration eligibility 改成 `source === installed`：未授信 sentinel 用例变红。
2. loader 路径改回 mutable source：staging Wire 变红。
3. 恢复 `allowInstalled` 布尔逃生口：类型/架构门禁变红。
4. static expert migration 对全部 discovered candidate 注册：迁移授信用例变红。
5. target write 后直接写 total receipt、跳过 source receipt：kill-point 恢复用例变红。
6. field patch 改回整文档 write 或移除 source CAS：双进程 selector 用例变红。
7. app-local 缺席时使用默认值：pending 用例变红。
8. vault receipt 前 cleanup，或把 secret 塞进普通 receipt：secret 恢复/泄漏扫描变红。
9. 单插件完成后清掉共享旧源：shared-selector barrier 用例变红。
10. 恢复 `beforeActivation`/组合根 expert migration 注册，或保留 A 的 bundled-only adapter 与统一
    coordinator 并行：删除边界/单执行路径扫描变红。
11. installed migration 改回主进程 import 或给 behavior registrar：执行边界/权限用例变红。

**主要文件**

- `packages/topos-plugin-runtime/src/{host-runtime,migration-coordinator,expert-package-migrations}.ts`
- `packages/topos-host/src/main.ts`、`packages/topos-cli/src/cli.ts`
- runtime/acceptance migration 用例

### 切片 D：依赖安全的动态 activation、revoke/remove 与 failure verdict

**范围**

- coordinator 在 B 的 current verdict map/immutable snapshot 上增加显式 transition plan 与 generation；
  不重建第二张动态状态表。
- 实现 enable/disable/revoke/remove；required consumers 逆拓扑 drain，正拓扑 activation。
- Host RPC 与 CLI 控制面在本片才原子注册 enable/disable/revoke/remove handlers；注册前沿用 B 的明确
  unsupported verdict，注册后每个 handler 必须走 coordinator，不得保留直写 ledger 的旁路。
- revoke/remove 的 admission step 先同步把 self 与 required dependents 的 generation/proxy 标成 draining，
  不等待 migration、compat、disposer 或文件系统；随后按逆拓扑 await 关闭。即使后续 cleanup 失败，行为
  能力也不得复活。
- 清 behavior approval/写 remove intent 时同时持久化 exact-digest recovery hold。hold 只授权受控
  migration/compat executor，不是第二份行为 trust；remove 可在 hold 稳定后删除 mutable source reference，
  但 staged object 不得物理删除/GC。
- migration hold 在 total receipt 齐全或受限恢复包验证后释放；**任何声明 compat 的 object 在 H 之前写成
  permanent hold**，不因 revoke、remove、重启、当前无会话或 refcount=0 释放。H 取得逐事件/工具 receipts
  后再按其规则解除。
- `disable` 同样立即 drain，但保留 behavior approval 与 recovery hold，允许以后显式 enable。

**Red**

- required provider disable/revoke/remove 时 consumer lease 先失效，consumer disposer 先于 provider；provider
  activation 失败时 consumer 入口不执行。
- optional provider 消失后 consumer degraded，捕获过 provider handle 的 consumer 用新 generation 重建。
- 动态 load/activate/声明对账失败后 catalog 立即稳定显示 `failed + code/reason`；不得回到 disabled。
- disposer 超时/失败为 `disabled-with-leaks`，旧 generation 不复活；重新 enable 创建更高 generation。
- remove 时目录 digest 已变化则拒删；删除失败保留 durable intent 与 failed verdict，重启后可重试。
- migration pending/failed 时 revoke/remove 仍立即让旧 tool/control/background/run proxy 抛
  `SCOPE_EXPIRED`，并留下 exact-digest hold；只把物理 object deletion/GC 标为
  `PLUGIN_MIGRATION_RECOVERY_REQUIRED`。恢复包摘要不匹配不能释放 hold。
- 声明 compat 的插件即使没有当前历史会话，也在 D 重启后恢复 permanent hold；尝试 GC 必须稳定返回
  `PLUGIN_COMPAT_RECOVERY_HELD`。这条一直保持到 H 的 receipts 释放证明接管。
- enable 与 revoke 从同一 active revision 并发时，revoke 一旦进入 admission 就具有安全优先级：新
  generation 不发布，旧 generation 已失效；最终 ledger desired=false、behavior approval 清除、hold 保留。

**Wire**

- 控制面边界纵切先用 B 产物证明四个 mutation 均被拒，再切到 D 注册表证明四个 handler 全部存在且各自
  进入 coordinator transition；删掉任一注册或把任一路由接成 no-op/直写 store，纵切精确变红。
- synthetic installed provider + required consumer 从 approve→enable→active→provider disable→两者退出完整纵切；
  catalog、registry 与 generation snapshot 每一步一致。
- 任一管理 RPC 的 success response 都包含已经收敛的新 revision/snapshot。
- pending migration 与 declared compat 的 revoke/remove 纵切证明：行为立即消失，后台/子进程已退出，
  staged object 与 recovery hold 跨重启仍在；物理 GC 被拒，而受限 migration/compat executor 仍能按 exact
  digest 恢复。

**变异**

1. stop 顺序改成正拓扑：依赖 disposer 顺序用例变红。
2. 只停 provider、不扩 required reverse closure：consumer lease 用例变红。
3. `#enable()` catch 后重新抛但不写 verdict：动态失败 catalog 用例变红。
4. remove 在 drain 前删 source/object：在飞 generation/恢复用例变红。
5. 重新 enable 复用旧 identity：epoch/generation 用例变红。
6. migration pending 时让 revoke 等待或拒绝：立即失效纵切变红。
7. revoke 后把 recovery hold 当 behavior approval、允许重新 activate：权限分离用例变红。
8. remove/refcount=0 时 GC declared-compat object：D→H permanent hold 用例变红。
9. 导出恢复包但漏 journal/receipt 或 digest 仍释放 migration hold：恢复包重放验收变红。
10. enable/revoke 竞争让 enable 最后写赢：安全优先级并发用例变红。

**主要文件**

- `packages/topos-plugin-runtime/src/{host-runtime,candidate-pipeline,dependency-graph,activation}.ts`
- activation P1 的 `data-scopes.ts`、slot lease 与 cleanup 原语
- runtime host/dependency/candidate 测试

### 切片 E：Host 的 run、background 与 catalog 真 Wire

**范围**

- Host 保存 lifecycle coordinator/runtime snapshot provider，不保存启动时 catalog 数组。
- plugin list、commands、prompts、run preparation、run wiring 和 data scopes 统一使用一次 pinned snapshot。
- background controller 改为按当前 registry/generation 动态 diff，不冻结构造时记录。
- capability UI 动作只提交 lifecycle intent；`disabled.json` 退出运行期判定。
- 同片切掉 Host 对旧 kernel registry 的**全部新行为生产消费者**：工具、prompt flags/dirs、专家与专家包、
  slash command、events/interceptors、run attachment 和后台入口不再读 `kernelPlugin*Of`，Host 启动不再为
  fresh run 调 `bootKernelPlugins()`。旧 App listing/静态资源兼容可以暂留到 G，但只能读取静态事实，
  不能借此重新执行旧入口。
- 历史会话在 H 的受信 compat capsule 尚未接管前明确 fail-closed；不得为了让 E 暂时全绿而保留旧动态
  projector loader。E 的 Green 包含“需要 compat 时给出阻断诊断”，不包含偷偷回退旧轨。

**Red**

- 重启恢复一个 approved+desired installed 插件时，bundled capability 同步不把它关闭。
- Host 在线 enable installed 插件后，同一 committed snapshot 中 command/tool/prompt/run attachment 与
  background 全部出现；disable 后全部消失，后台 close 已 await。
- enable 期间发起 run：要么完整取得旧 snapshot，要么完整取得新 snapshot，不能工具已新而 prompt 仍旧。
- 动态 background contribution 不是 Host 构造时已有记录，也能启动；generation 更换时旧 handle 先关。
- 放入一个可执行 sentinel 的 `toposKernel` 包后，Host 的 fresh run、workspace prompt、command、expert、
  event/interceptor 与 background 全部零命中；只允许旧静态 listing/升级诊断看到其 manifest 摘要。
- 删除 unified registry 的某类消费 adapter 后对应 Host Wire 必须红，证明不是“旧 kernel fallback 还在所以
  看起来能跑”。

**Wire**

- 从真实 installed 目录 staging、approve、enable，经 Host RPC 到一次真实 run 与后台 sentinel；随后
  disable/revoke，证明下一 run 不可见且旧 lease fail-closed。
- `plugin.list` 在 activation failure 后读到实时 failed verdict，不需要重启或重装 catalog。
- Host 生产源码对 `bootKernelPlugins`、`kernelPluginToolsOf`、`kernelPluginExpertsOf`、
  `kernelPluginPromptFlagsOf`、旧 command/runtime registry 的引用归零；保留到 G/H 的静态管理/历史文字必须
  有精确白名单，不能整目录豁免。

**变异**

1. `enabledPluginIdsOf()` 恢复 capability/bundled 二次计算：重启 installed 用例变红。
2. background controller 恢复构造时 `records`：动态 enable sentinel 用例变红。
3. run preparation 与 run wiring 分别读取两次 live snapshot：竞态屏障用例变红。
4. catalog RPC 恢复 WeakMap 启动数组：动态 failure 用例变红。
5. 给任一 Host 新行为路径恢复 kernel fallback：负向边界扫描或 sentinel 用例变红。
6. 删除 unified adapter 后让 kernel fallback 顶上：对应正向 Wire 必须仍红，防止假切流。

**主要文件**

- `packages/topos-host/src/{main,plugin-catalog-rpc,enabled-plugin-set,plugin-background-services}.ts`
- `plugin-run-preparation.ts`、`run-wiring.ts`、`plugin-command-rpc.ts`、`host.ts`
- Host lifecycle/background/run Wire 用例

### 切片 F：CLI 同轨与双进程收口

**范围**

- CLI startup/run/REPL 改读 runtime snapshot，删除环境/registry 二次 enabled 集合。
- plugin management 在 daemon 在线时只走 RPC；offline writer lease 路径完成本地 reconcile 才返回。
- 建立 Host/CLI 同 home 的真实 child-process 端到端，并迁走旧 terminal trust 行为。
- 同片删除 CLI 的 `bootCliKernelPlugins()`、`commands/runtime-plugins.ts` 旧二次启动，以及
  runtime-options/scopes/plugin-wiring/expert-team/REPL command 对旧 registry 的消费；CLI 不再是
  `toposKernel` 的执行宿主。

**Red**

- Host 已在线时 CLI approve/enable 后，Host background 与下一 run 在命令返回前已可见新 generation。
- daemon/CLI 同时对旧 revision 操作，只有一个提交；输家得到最新 digest/revision 后可显式重试。
- 同一 ledger revision 下 Host 与 CLI 对 installed/required dependencies/failure code 得到相同 verdict。
- 持续 CLI 的 run-1 固定旧 snapshot；run-2 才取得新 revision；没有半轮热换。
- 可执行 sentinel 的 `toposKernel` 包不能进入 CLI tool/prompt/expert/command/event 路径；删掉 unified
  adapter 后 CLI Wire 必须红，不能由旧 loader 兜底。

**Wire**

- 真实 daemon child process + 真实 CLI process + synthetic installed package：
  `approval-required → approve(disabled) → enable → Host background/Host run/CLI run → disable → revoke → remove`。
- 重启 Host 与重新执行 CLI 后状态不依赖旧 `plugin.kernel.*` 或进程内缓存。
- CLI 生产源码对 `bootCliKernelPlugins`、`bootKernelPlugins` 和旧 runtime plugin registry 引用归零；旧
  manifest 只在拒收/升级诊断 fixture 出现。

**变异**

1. CLI 管理命令直接写 lifecycle doc：双进程收敛用例变红。
2. CLI run 恢复 `enabledCliPluginIds()`：同 revision 对照变红。
3. management response 提前到 runtime/background reconcile 之前：同步屏障用例变红。
4. Host 启动在取得 writer ownership 前读 ledger：启动竞争用例变红。
5. 恢复 CLI kernel fallback 或旧二次 boot：负向边界/sentinel 用例变红。

**主要文件**

- `packages/topos-cli/src/cli.ts`
- `commands/plugin-enabled-policy.ts`、`runtime-run-body.ts`、connect/REPL 与 plugin management 命令
- Host lifecycle RPC 与双进程 acceptance fixture

### 切片 G：App 管理面与资源面切到 catalog/staged object

**范围**

- App 插件页只消费 B 起建立的 snapshot DTO 与通用 approve/enable/disable/revoke/remove RPC；删除
  kernel listing、影子 DTO、第二张 pane 与 live-state 分支。
- surface/resource session 绑定 `{pluginId,digest,generation,stagedObject}`；未授信、摘要 changed、disabled
  的插件拿不到行为 surface。management surface 若允许，必须是 manifest 明确声明、只给管理能力的独立
  realm，不能复用行为入口。
- 静态资源只从 exact staged object 读取；旧 `/plugin-asset/**` 对 JS 永久 fail-closed，不再重新扫
  `<home>/plugins` 或读取旧 trust ledger。
- 删除 Host `plugin.kernel.*` RPC、`kernel-trust.ts` 的生产调用和 App `KernelPlugin*` 整族。此片完成后
  产品面只有一个插件列表、一套状态机与一个资源授权判据。

**Red**

- approval-required、changed、disabled、active、failed、revoked/removed 的界面状态全部来自同一 snapshot
  revision；App 不在本地合成同义状态。
- source 在批准后改变时，旧 surface/resource session 立即失效；新字节未重新 stage+approve 前不可读。
- disabled 插件的行为 surface、可执行 JS 与私有资源拒绝；active exact generation 可读；撤权/remove 后
  已打开 session 下一次调用 fail-closed。
- 旧 `registers.ui` 包不能在 App 主 realm 执行；旧 `/plugin-asset` JS 请求稳定拒绝，静态图片兼容若保留
  也必须 digest-bound 且不可执行。

**Wire**

- installed synthetic package 从 App list→approve(disabled)→enable→打开隔离 surface/资源→disable→
  revoke/remove 的桌面纵切，所有响应携带并核对 snapshot revision。
- 重启后不调用任一 `plugin.kernel.*` 即恢复同一状态；Host/App 源码与 RPC 表对旧管理符号归零。

**变异**

1. App 恢复 kernel listing 与新 catalog 合并：单状态源边界红。
2. resource handler 改回按 mutable install path 或旧 trust ledger 放行：摘要变化用例红。
3. disabled 仍开放行为 surface：surface 授权用例红。
4. 旧 `/plugin-asset` 对 JS 返回 200：可执行资源负向用例红。

**主要文件**

- `packages/topos-host/src/{control,plugin-assets,http-face,kernel-trust}.ts` 与通用 surface/resource session
- `packages/topos-app/src/features/capabilities/**/KernelPlugin*` 及 composition/live-state 调用链
- Host/App/desktop 的 catalog、surface、resource Wire

### 切片 H：受信 compat、历史回放与 core 旧协议物理删除

**范围**

- 按 design §15.1 接通发行签名/portable ownership proof、append-only ownership tombstone、受信 compat
  capsule 与逐事件 materialization receipt；compat 只从 exact staged/trusted bytes 执行。
- ownership claim/tombstone、逐事件 materialization receipt 与 legacy tool presentation receipt 都是必须回放
  的持久事实，不得只写 lifecycle DocStore。H 为这些新事件**显式抬高 protocol v1 的 minor**，major 保持
  1；既有 event type/payload 的冻结字节一律不改，只新增带独立 type/schema 的事件。协议协商沿用“主版本
  不同拒收、同主版本未知次版本照收、未知事件走逃生舱并逐字节保留”的既有规则。
- 对仍需支持的旧 event/tool id 完成字节等价 replay；未知或 capsule 缺失保持 fail-closed，不动态 import
  旧包猜 owner。
- 对 D 留下的 permanent compat recovery hold 做唯一释放裁决：只有本机已知日志所需的逐事件 model/UI
  materialization receipts、legacy tool presentation receipts 与 ownership tombstone 全部齐全且 canonical
  digest 对账后，才可把 capsule binary 移出热 object/允许本地 GC；ownership tombstone 永不随 hold 删除。
  日后导入旧日志仍只能请求 tombstone 指定的 exact digest 或显式认证的字节等价 capsule。
- 历史兼容闭合后删除 core 旧 manifest/trust/loader/discovery/registrar、Host 剩余只读 kernel survey/resource
  兼容和全部旧公开转出；成功 fixture 全改为 `toposPlugin`，旧字段只留拒收/迁移证明。

**Red**

- 有合法 ownership proof + exact compat digest 的旧会话产生与迁移前字节等价的模型投影；插件当前 disabled
  仍可回放，包缺席但 receipt 齐全也可回放。
- proof/capsule 缺失、digest/version 冲突、同 event/tool id 被另一插件认领时明确阻断；发现顺序不能改写
  owner。
- compat capsule 尝试注册 tool/background/control/network/AppEffect 时拒绝；它只拥有纯 codec/projector
  与受控 receipt 写入能力。
- 删除旧 loader 后导入未见第三方旧事件不会静默跳过，也不会恢复 `toposKernel` 执行。
- receipts 少一条、digest 冲突或 presentation receipt 未齐时，D 的 exact object hold 仍在且 GC 拒绝；全部
  齐全后只释放本地 binary hold，append-only ownership tombstone 与未来 exact-digest 请求事实仍保留。
- 新 reader 回放旧 minor 日志时不得因缺少 H 事件拒收：已物化旧事实照常读取，需要 capsule/receipt 的历史
  输入则明确进入 recovery-required，绝不能伪造 receipt；旧 reader 读取 H 的新 minor 日志时接受同 major，
  把不认识的 claim/tombstone/receipt 事件经 unknown-event escape hatch 原字节保存并继续处理已知事件。
- future minor + 同 major 的合成日志被当前 reader 接受且未知事件可 round-trip；major=2 的合成日志在投影前
  明确拒绝。旧 minor writer 与新 reader、新 minor writer 与旧 reader、当前 reader 与 future minor writer
  的协商矩阵都必须有回归，不能只测 schema parser 单边成功。

**Wire**

- 旧日志→ownership proof→trusted capsule→materialization receipt→core replay→App transcript 的完整纵切，
  与 fresh installed catalog→run 纵切同时通过。
- 真实持久 EventStore 纵切写入新 ownership/receipt 事件，断言 envelope 的 protocol minor 已提升且旧事件
  canonical bytes 未变；再用新/旧 minor reader fixture 双向回放，unknown-event escape hatch 导出后字节
  相同，unsupported major 仍被拒绝。
- D 创建 permanent hold→H 补齐 receipts→释放 binary hold→GC→再次回放仅依赖 receipts 的纵切通过；随后
  导入更旧日志时能从 tombstone 准确报告所需 capsule digest，而不是猜 owner。
- 全仓生产源码、metadata、构建产物对 `toposKernel`、`KernelPluginRegistry`、`bootKernelPlugins`、
  `plugin.kernel.*` 归零；拒收测试与历史设计文字用精确白名单。

**变异**

1. manifest discovery 自动创建 ownership claim：冲突/顺序用例红。
2. compat digest 不对账仍执行：capsule 授信用例红。
3. 未知旧事件静默跳过：历史模型投影 Wire 红。
4. 恢复旧 parser、loader、RPC 或 core projector switch：物理边界扫描红。
5. receipts 未齐就释放 D 的 permanent hold，或释放 hold 时删 ownership tombstone：hold/未来导入用例红。
6. 新事件仍宣称旧 protocol minor、修改旧 event bytes，或把同 major 未知事件当 fatal：版本协商/字节冻结
   矩阵变红。
7. 旧 reader 丢弃 unknown receipt/tombstone 而不是走逃生舱：round-trip 与未来导入恢复用例变红。

**主要文件**

- plugin-owned compat entries、ownership registry/materialization pipeline
- protocol v1 minor 常量、事件 union/codec、unknown-event escape hatch 与版本协商回归
- `packages/topos-core/src/plugin/**`、`src/node/kernel-plugins.ts`、
  `src/composition/{kernel-plugins,kernel-plugin-contrib}.ts` 与旧转出
- Host 剩余 kernel survey/resource 兼容、历史 replay acceptance

## 五、失败 verdict 最小矩阵

| 失败点                                    | 对外 state             | 必需 code/效果                                        |
| ----------------------------------------- | ---------------------- | ----------------------------------------------------- |
| source 在 staging 中变化                  | 不产生可执行候选       | `PLUGIN_SOURCE_CHANGED_DURING_STAGE`                  |
| object publish 冲突/无 committed seal     | `failed`               | `PLUGIN_OBJECT_PUBLISH_CONFLICT`，绝不读半对象        |
| 模块解析逃出 staged closure               | `incompatible`         | `PLUGIN_MODULE_RESOLUTION_OUTSIDE_OBJECT`             |
| native addon 平台/ABI/摘要不符            | `incompatible`         | `PLUGIN_NATIVE_ADDON_INCOMPATIBLE`                    |
| staged digest 与已批准摘要不同            | `approval-required`    | `PLUGIN_APPROVAL_DIGEST_CHANGED`，desired=false       |
| 无跨进程协调能力                          | `unavailable`          | `PLUGIN_LIFECYCLE_COORDINATION_UNAVAILABLE`           |
| stale revision/digest mutation            | 保持原 state           | `PLUGIN_LIFECYCLE_CONFLICT`，返回最新 snapshot        |
| 必需迁移源/app-local source 缺失          | `migration-pending`    | `MIGRATION_SOURCE_MISSING`                            |
| migration selector/source/target CAS 冲突 | `failed`               | 具体 migration conflict code，不覆盖新值              |
| migration 执行/计划/receipt 恢复失败      | `failed`               | 保留 journal 与具体 code/reason，不行为激活           |
| revoke/remove 后 migration 尚未可回收     | 行为已 revoked         | `PLUGIN_MIGRATION_RECOVERY_REQUIRED`，object hold     |
| D→H compat receipts 尚未齐全              | 行为已 revoked/removed | `PLUGIN_COMPAT_RECOVERY_HELD`，永久禁止 GC            |
| required dependency 不可用                | `unavailable`          | `PLUGIN_DEPENDENCY_UNAVAILABLE`，入口不执行           |
| behavior load/activate 失败               | `failed`               | `PLUGIN_LOAD_FAILED` 或更具体 code，写入当前 snapshot |
| drain 超时或 disposer 失败                | `disabled-with-leaks`  | 新入口已拒绝，旧 generation 永不复活                  |
| remove 前摘要变化                         | 保持未删除             | `PLUGIN_REMOVE_DIGEST_CHANGED`，不得删新内容          |
| remove 文件系统失败                       | `failed`               | `PLUGIN_REMOVE_FAILED`，保留 durable intent 供重试    |

任何非 active 状态都必须有机器码、原因与可执行下一步。不能用空 contribution 列表或旧 initial verdict
伪装成功；也不能因为 activation promise reject 就让 catalog 继续显示 disabled。

## 六、文件冲突边界与实施纪律

当前工作树已有 activation P1 未提交改动。以下是**共享热点**，installed lifecycle 实现不得与 P1
并行编辑：

- `packages/topos-plugin-runtime/src/host-runtime.ts`
- `packages/topos-plugin-runtime/src/candidate-pipeline.ts`
- `packages/topos-plugin-runtime/src/dependency-graph.ts`
- `packages/topos-plugin-runtime/src/index.ts`
- `packages/topos-host/src/enabled-plugin-set.ts`
- `packages/topos-host/src/plugin-data-scopes.ts`
- `packages/topos-host/src/run-driver.ts`
- `packages/topos-cli/src/cli.ts`
- `packages/topos-cli/src/commands/plugin-enabled-policy.ts`
- `packages/topos-cli/src/commands/runtime-run-body.ts`

切片 D/E 还依赖 activation P1 的 generation epoch、scope invalidation 和异步 cleanup 契约。正确顺序是：

1. 先把 P1 自己的 Red/Green/Wire/变异收口成稳定基线；
2. 再从该基线实施 A→H；
3. A/B 可以新增独立 staging/ledger 文件，但一旦需要改上述热点，就必须串行合并，不能靠事后手工拼
   两套 state machine；
4. migration coordinator 与 `main.ts`/`cli.ts` 属于切片 C 的独占编辑面；background/run 文件属于 E；
   CLI run 文件属于 F；App/资源属于 G；历史协议/core 删除属于 H，不跨片提前“顺手接线”；
5. 每片的 mutation 都先保存 SHA-256，改坏、确认指定用例红、逐字节恢复并复验摘要；杀不死时补有区分力
   的断言，不放宽判据。

本诊断文件是交接物，不授权在当前脏工作树上追加实现。下一实现代理应从稳定的 P1 基线开始，只读本文
即可按切片 A 起步；若 P1 最终接口改变了 generation/scope 契约，先更新本文对应边界，不得默默猜测。

## 七、完成判据

只有下面条件全部成立，installed lifecycle 才可宣告闭合：

- 未授信 installed 包的 behavior、migration、expert migration、compat 和资源入口执行次数均为零；
- 执行根是 exact-approved 的不可变 staged object，不再从 `<home>/plugins` 延迟 import；
- bundled 行为通过不公开的 trusted executable channel 保持可用，public catalog 永远是无函数纯数据；
- bare specifier、imports/exports、动态 ESM/CJS 与 native addon 均被 sealed dependency closure 约束，父
  `node_modules` 不能成为隐形执行输入；object publish 的双进程竞争与各 kill point 都不暴露半对象；
- approve 与 enable 是两个持久、可并发验证的动作；旧 trust 不自动授权新摘要；
- daemon/CLI mutation 具有 writer ownership + expected revision/digest CAS，成功响应意味着 live runtime 已
  收敛；
- migration 的 target/source/secret/app-local/shared selector 在崩溃与并发下均可幂等恢复；revoke/remove
  总是立即撤销行为能力，未完成迁移或缺恢复包只阻止 exact staged bytes 的物理删除/GC；
- D 对声明 compat 的 object 持久化 permanent exact-digest hold，H 只有在 receipts 齐全后才解除 binary
  hold，且永不删除 ownership tombstone；
- required consumers 先于 provider 逆拓扑 drain，旧 generation 句柄立即 fail-closed；
- Host catalog、run、prompt、command、data scope、background 与 CLI run 只读同一 runtime snapshot；
- 动态 enable 的 installed contribution 真正进入 Host/CLI，动态失败真正在 catalog 留下当前 verdict；
- 重启不被 bundled-only policy 覆盖，双进程并发不丢更新，remove 不误删摘要已经变化的目录；
- Host/CLI 新行为不再有 kernel fallback，App/资源只走 catalog/staged object，历史 replay 只走受信 compat
  capsule；旧 core/kernel 协议最终物理归零；
- 八个切片各自有 Red、真实 Wire、手工变异记录与旧路径删除证据。

在此之前，任何“installed 已支持 approve/enable/revoke/remove”的表述都不成立；最多只能说局部原语或
进程内状态机通过了单元测试。
