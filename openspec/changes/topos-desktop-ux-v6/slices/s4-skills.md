# S4 实施回执（阶段 A 与 B）

日期：2026-11-26。范围：不依赖 S1a 的技能插件能力与控制面；未实施 v6 界面，不作为场景视觉验收回执。

## 已实现与真实接线

- C08：随包真实离线目录 `packages/topos-plugin-skill/assets/catalog.json` 只索引本插件已有 `assets/skills/create-topos-plugin`，不复制设计样本、不生成作者、版本或下载量。支持本机目录包/单技能目录预览、来源校验、不可变快照、分类与搜索、未知分类提示、来源注册与独立副本安装。
- 上传压缩包新增“仅预览”提交点，继续使用已有分块上传和安全解包；预览不安装，随后 `skill.copy.create` 才安装。`skill.import.discard` 清理所属上传暂存，不删除用户选择的原目录。
- 副本有独立 copyId、安装名、显示名、来源摘要、可选真实声明版本及作用域。按操作标识幂等、排他占用目录、主正文最后原子发布；并发同名不覆盖。事务状态可查询和列举，重新访问本地目录会恢复当前范围的遗留事务；发布后丢回执可恢复原身份，未发布正文的自有目录可清理。恢复记录重新校验当前用户/工作区与目标路径，拒绝篡改的跨范围删除。
- C09：精确区分公开、预置、用户与工作区来源；文件清单、安全逐文件读取、主正文原文编辑、修订冲突、用户级草稿与逐文件阅读位置。保留主文件实际大小写、BOM、换行和头信息；公开/预置/支持文件均由服务端拒绝编辑。草稿恢复区分可恢复、冲突、已保存及不可用，后台不自动覆盖正文。
- C10：S4 来源解析与 S6 四个 peer 操作的最小适配已实现。添加前校验公开来源并固定快照，按 S6 spec 转发；没有 S6/peers 时明确不可用。S4 不修改定义存储、不创建会话或运行、不执行技能。
- C22：公开与本地目录控制面选择 remote 时返回真实未连接态和空 items，不能用本机数据冒充远程。
- `src/control.ts` 将新增方法接入既有 `skillControl`，`src/plugin.ts` 已有注册循环实际登记它们；manifest 同步声明 controls、peer-only 解析方法、存储用途及对定义插件的可选依赖。没有平台专属路由、平台包修改、静态 workspace 依赖或 lockfile 变更。
- 既有启停、移除、安装与技能来源叠加保留；副本显示名由来源回执提供，合并时保留技能原有头像等元数据。

## 公共接口与签名

浏览器安全类型入口：`@topos/plugin-skill/library-types`，源码为 `packages/topos-plugin-skill/src/library-types.ts`；导出 `PublishedSkillRef`、`SkillResourceRef`、`CatalogEntry`、`CatalogDocument`、`CatalogItem`、`SkillInstallScope`、`SkillCopyReceipt`、`DefinitionSkillSource`、`SkillFile` 与 `SKILL_CATEGORIES`。

Node 控制入口仍为插件的公开 control 注册机制；消费者用 `PluginSurfaceClient.callControl` 或声明依赖后的 `peers.call`，不深引用源码。内部汇总位于 `src/library-control.ts` 的 `SKILL_LIBRARY_METHODS` / `handleSkillLibrary(context, method, params): Promise<unknown>`，真实外部入口为既有 `src/control.ts` 的 `handleSkillControl`。

| 方法                           | 输入与结果                                                                                                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skill.catalog.list`           | `{query?,category?,sort?:'name'                                                                                                                                                     | 'updated',sourceId?,scope?}`→`{status,items:CatalogItem[],total}`；remote 返回 `{status:'unconnected',items:[],reason:'provider-unavailable'}`。 |
| `skill.local.list`             | `{scope?:'user'                                                                                                                                                                     | 'workspace'                                                                                                                                      | 'remote',workspaceId?,query?}`→`{status,items:[{name,displayName,enabled,resource}],stateError,total}`。workspace 必须带真实身份；按工作区→用户→预置叠加。user 不混入工作区层。 |
| `skill.import.preview`         | `{source:绝对本机目录}` → `{previewId,kind:'catalog'                                                                                                                                | 'skill',items,expiresAt}`；没有安装副作用。目录包索引为版本化 `catalog.json`。                                                                   |
| `skill.archive-upload.preview` | `{uploadId}` → 同上；消耗已完整上传的会话。begin/append/abort 沿既有方法。                                                                                                          |
| `skill.import.discard`         | `{previewId}` → `{discarded:true}`；清理该预览所属上传暂存和预览文档，外部原目录不变。                                                                                              |
| `skill.catalog.import`         | `{previewId}` → `{items:CatalogItem[]}`；确认前重新核对原始索引、元数据及内容摘要。                                                                                                 |
| `skill.copy.create`            | `{resource:PublishedSkillRef,previewId?,operationId,name,displayName,scope:SkillInstallScope}` → `SkillCopyReceipt`。必须显式给安装名；冲突返回 `SKILL_NAME_CONFLICT`，不自动覆盖。 |
| `skill.operation.status`       | `{operationId}` → `{status:'missing'}` 或 `{status,receipt}`；pending 在独占锁内恢复。                                                                                              |
| `skill.operation.list`         | `{scope?:'user'                                                                                                                                                                     | 'workspace',workspaceId?}`→`{operations:[{status,receipt}]}`；恢复指定范围，不扫描其他用户。                                                     |
| `skill.document.list`          | `{resource:SkillResourceRef}` → `{resource,main,files:SkillFile[],truncated,links}`；主文件取实际大小写。                                                                           |
| `skill.document.read`          | `{resource,path?}` → 文本的 `{resource,path,revision,body,editable}`，或 `{path,revision?,editable:false,unavailable:'too-large'                                                    | 'binary'}`。                                                                                                                                     |
| `skill.document.write`         | `{resource,path?,baseRevision,body}` → `{path,revision,saved:true}`；只写当前身份的已存在、可写主正文，锁内核对修订。                                                               |
| `skill.reader.get`             | `{resource,path?}` → `{draft?,position?}`；draft 含 baseRevision/body/updatedAt，以及派生 recovery=`restorable/conflict/saved/unavailable`。                                        |
| `skill.reader.put`             | `{resource,path?,draft?:{baseRevision,body},position?:{revision,offset,anchor?}}` → `{saved:true}`。                                                                                |
| `skill.reader.discard`         | `{resource,path?}` → `{saved:true}`；只移除草稿，保留阅读位置。                                                                                                                     |

公开范围和目录元数据属于当前用户；调用方不能传其他 userId。新的安全修改要求 runtime 提供 DocStore.runExclusive；没有端口时明确不可用，不退化为无锁覆盖。

### C10：与 S6 的约定

控制面适配：`src/reference-control.ts`；来源类型：`@topos/plugin-skill/library-types` 的 `DefinitionSkillSource`。不 import S6 类型、不增加静态包依赖。manifest 对 `@topos/plugin-team` 为 `required:false`、`range:'*'`。

| S4 方法                                                                                       | 调用 S6 的方法与参数                                                                                |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `skill.reference.targets({workspaceId})`                                                      | `team.references.targets({workspaceId})`                                                            |
| `skill.reference.read({workspaceId,definitionId})`                                            | `team.references.read({workspaceId,definitionId})`                                                  |
| `skill.reference.add({workspaceId,definitionId,expectedRevision,resource:PublishedSkillRef})` | 校验并固定内容后调用 `team.references.add({workspaceId,definitionId,expectedRevision,reference})`。 |
| `skill.reference.remove({workspaceId,definitionId,expectedRevision,referenceId})`             | `team.references.remove`，保持相同参数；不删除来源或副本。                                          |

`reference = {providerId:'@topos/plugin-skill',sourceId,digest,version:string|null,scope:'user',displayName}`。referenceId、addedAt、定义 revision 与幂等行为由 S6 拥有；不使用 S4 原 spec 中草拟的 definition.references.* 名称或 operationId 签名。

来源端方法：`skill.reference.resolve({sourceId:string,digest:string,path?:string})`，仅 peer 可调用，返回上述 document.read 的文档字段及 `{files:SkillFile[],truncated:boolean}`。path 是同一固定快照内的相对路径。默认读取主正文；无对应摘要时报错，不读取最新版本或同名本地副本。S6 应声明对本插件的可选依赖，并通过公开 peers 在其真实运行输入路径消费；不能读取快照的物理路径。

稳定身份算法 v1：sourceId = SHA-256(UTF-8(JSON.stringify(['catalog-entry-v1', catalogId, entryId])))。因此 sourceId 已标识目录中的单个条目，可适配 S6 不带 entryId 的来源字段；目录 UI 的 PublishedSkillRef 仍保留 entryId 供核对。
内容摘要 v1：以 `skill-resource-v1\n` 开头，将相对路径按字符串序排序；逐项追加 UTF-8 的 `JSON.stringify([path,字节数]) + '\n'`，再追加原始字节，最后取 SHA-256。路径用 `/` 分隔，不剥 BOM、不改换行，不纳入副本元数据文件 `skill-copy.json`。脚本可执行权限复制保留，但权限位不参与内容摘要。

## 持久化与恢复边界

- 用户内容仍经 `layout.user(uid).dataDir('skills')`，工作区内容经公开 workspace 句柄的 scope 进入既有 skills 子目录。用户停用集不改格式、不迁移。
- 新目录资料经 `layout.user(uid).dataDir('skill-catalog')`：`sources.json`、`snapshots/<digest>/`、`revisions/<sourceId>/<digest>.json`、`previews/<id>.json`、`operations/<operationId>.json`，以及上传解包暂存。文档经 `userDataDocKey`/DocStore，字节资源仅在本插件自有目录中。
- 阅读状态经 `userDataDocKey(uid,'skills','reader/<身份摘要>.json')`，身份包含归一化资源及相对文件路径；版本均为 1。损坏/未知版本不当作空状态覆盖；无旧版新文档，因此无需迁移既有资料。
- 限制：文本读取/编辑 1 MiB；单资源及目录包总计 256 MiB；文件/条目 2000、递归深度 16。超限/二进制/软链明确拒绝或报告不可用，不静默返回截断正文。
- 不声称断电、磁盘故障、Windows 真机或外部进程任意改写期间的完整保证；此次恢复证据来自真实临时目录、原子文档、故障注入及重新读取。预览取消有显式 discard；硬中断后未引用快照和过期上传暂存的自动回收未实现，本轮不会删除固定引用依赖的历史快照。

## 验证与变异证据

Red：新增最初 20 条控制面行为用例，全部因尚无对应 control 方法失败。后续补充了上传预览/清理、头像元数据保留、缺工作区不回退、草稿恢复及事务异常用例。

受影响插件测试命令（不跑全仓）：

```sh
pnpm --filter @topos/plugin-skill exec vitest run test/skill-library-control.test.ts test/copy-control.test.ts test/control.test.ts test/plugin-entry.test.ts test/management-state-control.test.ts test/catalog-wiring.test.ts test/managed-path.test.ts test/skill-subfile.test.ts test/public-surface.test.ts test/archive-upload.test.ts test/skill-install-atomic.test.ts test/skill-install-archive.test.ts test/user-assets.test.ts
pnpm --filter @topos/plugin-skill typecheck
pnpm --filter @topos/plugin-skill lint
```

最终结果见本回执末尾核验记录。类型检查起初缺 core 子路径构建产物，先按授权运行 `pnpm --filter @topos/core build` 成功，再运行本插件 typecheck；未修改 core 源码。

本次 manifest/存储/可选 peer 声明对应的边界验收：

```sh
pnpm --filter @topos/plugin-acceptance exec vitest run test/package/bundled-manifest-contract.test.ts test/package/plugin-cross-package-boundary.test.ts test/package/plugin-no-platform-layout.test.ts test/package/plugin-no-platform-path.test.ts
```

结果：4 文件、40 用例通过。曾发现并修正本插件的 storage purpose 格式、缺少依赖 range、以及会与平台目录规则混淆的元数据文件命名；未改守卫、豁免或其他插件。

变异：在 `src/document-control.ts` 给修订冲突判定加上默认不成立的条件，临时禁用冲突拦截；运行 `vitest run test/skill-library-control.test.ts -t '两个相同修订的并发写入'`，1 条用例失败，实测两次写入都 fulfilled（正确结果应只有一次）。捕获退出码 1 后 finally 逐字节恢复，恢复当时 SHA-256 为 `e2a92e10f2dccb39b51461de1fb9bba7524a2179a5784e09f05f6dd3eb6412d6`；后续合法的参数校验改动及格式化已重新跑验证，不将此摘要冒充最终文件摘要。

## 留到界面阶段及汇聚验证

- 全部 22 个界面场景尚未作为 v6 产品页面完成：37–47、92、106、112、121–128。后端能力已覆盖其可独立实现部分；集合壳、阅读/编辑组件、分类/文件/章节导航、白名单返回状态、焦点/关闭拦截、动态回包隔离、自动草稿落盘、亮暗/窄窗/材质都等 S1a。
- S6 未合入当前切片；C10 只验证 S4 节点校验与转发签名、缺席降级和来源端读取。真实 peer registry、定义持久化、撤销及新运行实际消费固定来源的跨片验收由 S4/S6 汇聚完成；不把 mock 回执算成运行 Wire 已完成。
- 未进行真机、视觉或全仓联调；不实现在线目录与远程设备能力。没有提交、推送或 lockfile 变更。
- 没有新的产品裁决问题。待依赖为 S1a 与 S6；过期暂存自动回收保留为明确未完成项，不阻塞当前显式导入/放弃与固定来源读取路径。

## 最终核验记录

- 本插件受影响用例：13 文件、102 用例通过，退出码 0；包含原有安装/启停/读取行为与新增事务、引用和草稿分支。
- `pnpm --filter @topos/plugin-skill typecheck`：通过，退出码 0。
- `pnpm --filter @topos/plugin-skill lint`：通过，退出码 0。
- 上述 4 项边界验收：40 用例通过，退出码 0。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：delta 档 PASS，边界已确认；只有本插件 package.json 的控制声明变更提示，无阻断项。此门禁不替代上面单独跑过的用例。
- `git diff --check`：通过；静态核对本次 TypeScript 文件均不超过 500 有效行。除本插件文件和本回执外没有产品改动。
- Sumi CLI 的环境会话与编辑 hook 的 Codex thread id 不一致，曾导致已确认仍被拒绝；通过正规 `boundary confirm --session` 将用户已确认记录登记到当前 thread 解决。没有绕过钩子；确认过程对设计文件产生的附加写入已还原，design.md 保持合入版本。

## 第二阶段 B：界面接线

日期：2026-11-26。以上为阶段 A 的历史记录。以下区分实现、自动化证据与尚未完成的视觉/宿主验收，不把 jsdom 用例当作浏览器或真机证据。

### 场景与真实入口

实际调用链：manifest 的 `skills` route surface → `surface/embedded.ts` → `mountSkillSurface` → `SurfaceConfigProvider` → `SkillCatalogPage` → `client.callControl` → 已有 `handleSkillControl`。没有新增平台路由、插件特判、设置页或依赖；插件不导入平台设置注册器。原有 `SkillCatalog` 导出保持兼容。

| 场景 id                  | 本轮实现与接线                                                                                                                                                                              | 验收边界                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 37、39–42、121、123、124 | `SkillCatalogPage.tsx`：S1a 集合壳、公开/本地页签、全部加 13 类、交集搜索、名称/实际更新时间排序、加载/失败/无结果/空态、远程未连接态；请求身份隔离迟到响应                                 | 已有行为用例；亮暗和窄窗尚未在浏览器验收                                               |
| 38、122                  | 本地资源列表与 `LocalSkillActions.tsx`：读取有效层后启停、用于新对话、删除确认、操作后刷新；身份不一致时不按名称误删另一层                                                                  | 管理继续调用既有方法，保留按名称停用和删除后下层回显语义；受影响旧用例纳入复验         |
| 43–45、92、125、126      | `SkillReaderPage.tsx`：整页阅读、真实文件清单、支持文件只读、正文单份独立滚动；目录读取实际渲染标题，支持不同 Markdown 标题语法；相对链接只跳转当前清单内文件；阅读位置按资源/文件/修订保存 | 使用 `--surface-reader/code` 稳定面，页面本身不重绘壁纸；材质和滚动几何待真机/浏览器   |
| 46、106                  | `use-skill-document.ts`：仅可写主正文编辑、原始头信息保留、串行草稿落盘、CAS 保存失败保留输入、恢复/冲突提示；页内返回、切文件、切来源及取消编辑走确认；保存期间不离开                      | 外层宿主切路由/关闭的确认协议缺席，不能算 106 全部完成；标准浏览器关闭事件仅是补充保护 |
| 47                       | `SkillCopyDialog.tsx`：名称与内部身份分离、用户/工作区落点、同一操作身份重试、通信失败查询事务回执、成功后打开副本                                                                          | 真实存储界面用例核对副本可编辑且公开原件不变                                           |
| 112                      | `SkillImportDialog.tsx`：本机目录/压缩包 → 校验预览 → 文件清单与分类提示 → 明确确认；目录包注册来源，普通技能仅安装选中项；取消后清理所属预览                                               | 上传晚到回包取消有专门用例；原生目录选择器尚未真机验证                                 |
| 127、128                 | `SkillReferenceDialog.tsx`：真实目标、只读目标禁选、当前定义修订、添加后回读、按 provider/source/digest 核对后显示具体目标、按当前引用身份撤销；缺席降级保留阅读/副本                       | UI 用例验证签名和回读，不冒充 S6 真实 peer 与新运行消费的跨片 Wire 验收                |

阶段 A 待续中，本轮已补：过期导入预览及其所属上传暂存自动清理；本地副本分类/来源元数据；页内编辑守卫、草稿队列、动态回包隔离与阅读位置；真实副本与公开来源切换。仍保留历史固定快照，不自动删除可能被定义引用的内容。

### S1a 消费与最小扩展

- 公共导入为 `@topos/ui/v6.js`：`CollectionShell`、`ChoiceStrip`、`ActionButton`、`TextField`、`TextAreaField`、`SelectField`、`EditorDialog`、`DangerConfirmation`。未修改 S1a 或其他切片文件。
- `skill-catalog.css` 仅在本片根下使用集合壳的 `data-layout='cards'` 调整为宽窗双列、760px 以下单列；580px 下文件栏 118px 与正文并排，动作换行。浮层样式使用本片 `.overlay.css` 命名空间，经已有嵌入式构建机制保留门户样式。
- 颜色只消费真实主题 token；稳定表面使用 `var(--surface-reader/code/solid)`，普通颜色通道使用 `hsl(var(--...))`；间距使用 `--space-page-block/inline` 和 `--space-card`。未新增动画，减少透明交由 S1a 稳定面处理。
- 集合壳没有标题右侧作用域/页签右侧排序插槽，两个控件放在公共 `actions` 工具条，不复制集合壳。原型顶部“插件/技能”跨页面分段尚未接入：现有公开导航表没有插件管理页的专用目标；保留宿主现有导航，不私拼平台路由。需要 S1/S5 汇聚时补目标句柄或裁决保留该差异。
- 放弃确认使用 S1a 的取消/放弃两个动作；需要保存时取消确认，再使用正文的保存动作。未扩写公共浮层的提交状态机。

### 接口与持久化增量

跨片公开类型仍从 `@topos/plugin-skill/library-types` 导入；阶段 A 的 C10 来源端与 S6 四个 peer 签名不变。

`skill.local.list({scope,workspaceId?,query?})` 的每项新增可选 `source: CatalogItem`、`categories`、`description`、`author`、`version`、`updatedAt`。`source` 仅从副本回执关联并重新核对固定来源后返回；来源缺失时不伪造关系，不影响副本阅读。没有来源关系的旧技能不显示公开/副本切换。

`src/import-preview.ts` 在创建预览及读取本机公开目录时，经 DocStore 的自有 `previews` 命名空间检查过期记录，并复用 `discardPreview` 的归属与路径校验清理。外部原目录、未过期预览和固定快照保留，未改存储格式或跨用户扫描。

浏览器私有适配点位于 `src/surface/library-client.ts`；`previewSkillArchive(client,file,options)` 位于 `src/surface/skill-surface-service.ts`，复用原分块上传，不调用旧的直接安装/覆盖确认流程。没有新增宿主公共接口。

### 测试、变异与视觉证据

- Red：草稿队列/文件跳转新用例先因缺模块失败；过期预览清理先因旧记录和暂存未清理失败；副本来源分类先因返回缺字段失败。对应实现后转绿。
- 行为覆盖：旧响应隔离、远程不回退、本机草稿保存顺序、保存失败保留、切文件确认/取消、真实 Markdown 章节定位、上传预览取消、引用修订/撤销/缺席。真实界面用例从实际组件调用控制层和临时 DocStore，核对创建副本、原文编辑、保存重读与公开原件不变；不 mock 核心存储或安装逻辑。
- jsdom 仅适配不支持的伪元素样式读取、媒体查询和尺寸观察，不声称验证布局。曾发现测试清理早于组件卸载时发出的阅读状态写入，已按实际在途 RPC 排空后再释放临时目录；未用固定 sleep。另将副本等待改为 RPC 完成事件，避免在文件 I/O 期间高频遍历整个正文的可访问树；不延长产品超时。
- `impeccable detect --json` 对新集合/阅读器/样式检查返回 `[]`；这只是静态辅助，不等于视觉通过。
- 已复看设计包公开目录、长文和引用确认的亮暗成对图，字段/分类文案核对 `ux6-state.js`、`ux6-catalog.js`。没有把设计样本金额、版本、作者、设备或下载量写进产品。
- 浏览器阻塞的实际证据：Vite 监听 `127.0.0.1:5184` 返回 `EPERM`；尝试临时离线页面后，Ego CLI 无法在当前沙箱启动；备用 CUA 返回 `The browser access host is unavailable`。没有提权或反复重试同一入口。临时验证文件仅在 `/tmp/topos-s4-ui`，不作为产品或验收截图交付。
- 新增草稿恢复/冲突/导入预览状态未补交 spec 计划中的事前 UX 图片；不能用已实现页面或静态检测追认为事前设计。此项与浏览器视觉评审一起保持未完成。

最终命令、统计和门禁结果在下方补记，未以阶段 A 的旧结果替代本轮验证。

### 待汇聚与真机验证

1. 宿主需提供通用插件界面离开/关闭确认端口，或由指挥指定 owner；`PluginSurfaceClient` 与 `SurfaceReport` 当前没有脏稿守卫字段。本片已拦截自己拥有的离开动作并持久化草稿，不能保证宿主强制关闭前最后一笔在途输入已落盘。
2. S6 真 registry、定义持久化、添加/撤销与新运行实际消费固定来源，需汇聚后联调。未连接时不展示样本目标或假成功。
3. 22 个场景的亮暗/580px 窄窗、长文滚动、字号、焦点归还、顶层 Esc、图片背景下实底阅读、减少透明/动态与原生材质，尚无浏览器/真机验收证据；另验原生目录选择、剪贴板草稿导出及应用重启恢复。
4. 原型顶部跨页面分段、工具条插槽差异和新增状态的事前图缺口，需指挥组织界面评审。没有修改平台或自行实现其他切片的能力来绕过边界。

### 第二阶段 B 最终验证记录

受影响包汇总命令：

```sh
pnpm --filter @topos/plugin-skill exec vitest run --maxWorkers=2 --minWorkers=1 test/skill-library-control.test.ts test/copy-control.test.ts test/control.test.ts test/management-state-control.test.ts test/plugin-entry.test.ts test/public-surface.test.ts test/archive-upload.test.ts test/skill-install-atomic.test.ts test/skill-install-archive.test.ts test/import-preview-cleanup.test.ts test/package/standalone-surface.test.ts test/surface
```

结果：19 文件、99 用例通过，退出码 0。默认并发及随后两工作进程的早期运行均有真实界面用例超时；诊断显示仍在等待 `skill.copy.create`，没有后台错误回包。改为在 `act` 中等待实际 RPC 完成事件后，上述汇总通过；没有修改产品超时、放宽断言或固定等待。

之后复核草稿提示，新增未修改/保存中/已保存/失败四态及放弃后的状态重置。新增用例先后因缺状态、放弃后残留已保存状态失败，修正后仅重跑直接受影响的用例：

```sh
pnpm --filter @topos/plugin-skill exec vitest run --maxWorkers=2 --minWorkers=1 test/surface/document-workflow.test.tsx test/surface/reader-navigation.test.tsx test/surface/catalog-workflow.test.tsx
pnpm --filter @topos/plugin-skill typecheck
pnpm --filter @topos/plugin-skill lint
```

结果：末次 3 文件、7 用例通过（包含新增状态回归），typecheck、lint 均退出码 0。其余已通过的控制层代码未在此之后修改。`git diff --check` 通过；本轮界面文件最大物理行数 284，未超过 500 有效行限制。

变异：临时把 `src/surface/reader-session.ts` 的串行 `pending.catch(...).then(() => write(body))` 改为直接 `write(body)`，运行该文件的用例，2 条中 1 条失败、1 条通过，退出码 1；失败证据是前一草稿尚未释放，后一草稿已经写入。finally 逐字节还原，SHA-256 为 `b6f85e2572792d7027d856e6e5c1817f78662a19a54f98ea92ea19576f4ffa7f`；还原后 2 条通过。未保留变异代码。

最终门禁命令：`node ./node_modules/@fantasticit/sumi/dist/bin.js run check --tier delta --base 76b54dbee9622bef9e8e22b5dbdb903d765408e2`。首次检查期间仍在修改界面测试，被门禁明确判为输入变化、结果不可信；按 next 在改动冻结后重跑，结果以下方终端核验补记为准。没有提交、推送、修改 lockfile、新增依赖或改守卫。

终端核验：`PASS check#r20261127005323586-e3879a tier=delta`，退出码 0；边界已确认，仅有本插件 manifest 控制声明的 info，无阻断项。最后一次 `git diff --check` 通过，队列源文件摘要与上述还原摘要一致。本条补记只记录结果，没有随后修改产品代码。
