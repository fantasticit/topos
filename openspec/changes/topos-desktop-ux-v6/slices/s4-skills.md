# S4 第二阶段 A 实施回执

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
