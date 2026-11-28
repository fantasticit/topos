# S4 技能目录、多文件长文阅读、编辑与引用

日期：2026-11-26。状态：第一阶段规格，待指挥审阅；本文中的新类型、方法和文件均为拟议契约，不表示已经实现。

## 1. 边界、证据与现状

### 支持范围

- 支持：C08 公开技能目录与副本安装、C09 多文件阅读与主正文编辑、C10 学习引用与克隆分离的技能端、C22 的远程设备范围未连接态，共 4 项能力、22 个场景。来源：用户选择及本 change 的 `design.md`、`gap-analysis.md` §3–4。
- 不处理：本阶段只写本文；不改产品、其他规格、实施回执、依赖或锁文件，不运行测试、构建、`boundary confirm`、`run check`，不提交或推送。产品阶段不实现在线目录服务、账号认证、远程设备读取或支持文件编辑。来源：用户选择。
- 可接受的异常：可选定义插件、工作区端口、目录来源缺席时明确降级，保留本机阅读和安装的可用路径。来源：常设边界。
- 兼容范围：保持用户→工作区→会话→运行归属、三层技能覆盖、按名称停用、既有安装入口；新文档使用版本化 JSON，未知主版本拒收，不静默改旧数据。来源：常设边界。
- 人工兜底：接口名称与来源资产由指挥冻结；无法确认的决定列在末节，不用样本冒充实现。来源：用户选择。

### 证据索引

所有 Topos 路径相对仓库根；Cindy 路径相对 `/tmp/topos-cindy-ux-reference/apps/desktop/src/`。以下为静态源码证据，不是运行验收。

| 编号 | 路径与可确认事实                                                                                                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T1   | `packages/topos-plugin-skill/src/management-control.ts`：`skill.list/read/write/remove/set-enabled/state`；读正文走叠加来源，写正文固定落当前工作区，删除寻找可移除层。不能由此推导出任意文件编辑或按指定层写入。                                                                                |
| T2   | 同包 `src/runtime.ts`、`overlay.ts`、`enabled-source.ts`：工作区优先于用户，再优先于预置资产；停用在叠加后过滤，按轮生成来源快照。                                                                                                                                                               |
| T3   | 同包 `src/user-skills.ts`、`state.ts`：用户技能经 `layout.user(uid).dataDir('skills')` 取得；停用经 `userDataDocKey(uid, 'skills', 'state.json')` 和 DocStore 读改写；不能自行拼平台布局。                                                                                                       |
| T4   | 同包 `src/control.ts`、`install.ts`、`archive-upload.ts`：已有目录、压缩包、分块上传安装；界面安装默认用户级。安装器先整批校验再暂存，逐目录替换，不是跨整批、跨崩溃事务；`force:false` 的前置检查不能单独证明并发不覆盖。                                                                       |
| T5   | 同包 `src/source.ts`、`ports.ts`、`tool.ts`：来源有 `load/list/dirOf?`；主文件认实际大小写；模型工具已经能读取根内子文件，使用 realpath/containsPath 边界。缺的是界面控制面文件树与安全读取，不能声称所有子文件能力都不存在。                                                                    |
| T6   | 同包 `src/surface/{standalone.tsx,SkillDetail.tsx,skill-surface-service.ts,skill-model.ts}`、`src/browser.ts`：当前是本地集合和模态正文；搜索、启停、移除、导入及 `conversation.create` 技能提及已有接线；没有公开来源、来源版本或独立副本标识。                                                 |
| T7   | 同包 `src/surface/{skill-markdown-body.tsx,markdown-body.ts}`：静态 Markdown 清洗和阅读时剥离头信息已有；相对链接当前只保留文字，尚未连到文件阅读器；编辑必须另取未剥离的原文。                                                                                                                  |
| T8   | `packages/topos-plugin-team/src/node/agent-control.ts`、`src/agent-profile.ts`：已有 Agent 档案列表与保存；所读档案解析未提供固定来源版本的技能引用字段。不能直接把已有 save 当作 C10。                                                                                                          |
| T9   | `packages/topos-plugin-node-api/src/{index.ts,peer-access.ts,data-scope.ts}`：control 有当前用户、工作区端口、runtime、代中止信号、可选 peers；peer 必须声明依赖，支持取消，排空后结果可能未知。`packages/topos-plugin-contract/src/peer-only-control-declaration.ts` 支持仅供 peer 的 control。 |
| T10  | `packages/topos-core/src/store/local/doc-store.ts`：DocStore 原子文档写入和 `runExclusive`；词法键检查不代替插件资源文件的 realpath 边界检查。                                                                                                                                                   |
| C1   | Cindy `renderer/features/skillhub/SkillhubMarketDetailView.tsx`：按来源、名称、版本列 published files，再按选中文件惰性读取；取消标志隔离过期结果。学习按钮写入 `/learn hub:…` 新任务草稿，并重置远程目标；克隆是另一操作。                                                                      |
| C2   | Cindy `renderer/features/skillhub/SkillhubDetailView.tsx`：多文件、本地原文编辑、脏稿离开确认、保存后重读与失效缓存；不是只有一个主文档。                                                                                                                                                        |
| C3   | Cindy `main/skillhub/registerIpc.ts` 的 `list-children/read-sibling-file/read-raw/write-file`：先校验扫描授权；内置文件只读；write-file 注释明确已有文件、1 MB 上限、realpath、临时文件替换。Topos 不照搬 Electron IPC 或绝对路径参数。                                                          |

设计包根记为 D：`/Users/custw/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/`。
已看图对照 D 的 `assets/v6/frames/{light,dark}-NNN.png`，NNN 为下表全部场景；另看 `narrow-{light,dark}-07.png`、`narrow-{light,dark}-08.png`、`{light,dark}-reader-full.png`。亮暗成对在内存中拼图对照，未生成附加仓库文件。
字段、交互与布局核对 D 的 `assets/v6/{routes.csv,catalog.js,ux6-catalog.js,ux6-state.js,ux6-dialogs.js,ux6-controller.js,app.js,design.css,ux6.css,meyli.css}`。原型参数只描述评审状态，不作为生产授权。图稿不能证明服务存在。

## 2. 场景清单与设计偏离

下表组件都归 `packages/topos-plugin-skill/src/surface/`；保留 `standalone.tsx` 的真实挂载，新增组件名为计划。依赖 S1a 的集合壳、控件、浮层、导航/返回及背景原语，最终导出名等 `slices/s1-interfaces.md`，不自行设计替代品。

共同偏离：不迁入任何样本技能、作者、版本、数量、下载量或设备；元数据缺席就省略，对应空数据用真实空态。公开目录本轮来自本机离线来源，明确显示来源性质，不声称在线市场已连接。`design.md` 四条口径裁决未直接删减本片场景；本片删减依据其“外部服务不处理”和本机闭环边界。

| id  | 场景 → 实现组件                                             | 与 v6 图稿的偏离及理由                                                                     |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 37  | 公开 → `SkillCatalogPage.tsx`                               | 公开资源按离线来源实际内容展示；无来源为空，不造推荐榜、下载量或默认作者。                 |
| 38  | 本地 → `SkillCatalogPage.tsx`、`SkillCard.tsx`              | 用真实有效来源及启停状态；不是固定三张卡。                                                 |
| 39  | 筛选 → `SkillCatalogPage.tsx`、`skill-model.ts`             | 研究分类可以真实为零；搜索、分类、来源、范围取交集。                                       |
| 40  | 加载 → `SkillCatalogPage.tsx`                               | 来自真实读取在途状态；不读 URL 的 `state=loading` 驱动生产状态。                           |
| 41  | 失败 → `SkillCatalogPage.tsx`                               | 保留筛选与来源，重试同一请求；损坏来源与没有来源分开。                                     |
| 42  | 无结果 → `SkillCatalogPage.tsx`                             | 数量按过滤结果计算；清除筛选不更换作用域或来源。                                           |
| 43  | 公开阅读 → `SkillReaderPage.tsx`                            | 只读的固定来源与修订；没有公开版本事实时不显示样本版本。                                   |
| 44  | 本地阅读 → `SkillReaderPage.tsx`                            | 明确当前工作区、当前用户或预置来源；不因同名把用户层当成工作区层。                         |
| 45  | 支持文件 → `SkillFileNavigation.tsx`、`SkillReaderPage.tsx` | 列真实文件，不固定两份 references；仅阅读，支持文件不显示编辑动作。                        |
| 46  | 本地编辑 → `SkillEditor.tsx`                                | 仅可写本地主正文；预置和公开来源只读，可先克隆。保存包含完整头信息。                       |
| 47  | 克隆确认 → `SkillCloneDialog.tsx`                           | 用户级和当前工作区是两种真实落点；显示名与内部副本身份分离，冲突不覆盖。                   |
| 92  | 壁纸下阅读 → `SkillReaderPage.tsx`                          | 依赖 S1a 背景合成原语，不让正文列重复绘制工作纸；降低透明时按 S1a 恢复实底。               |
| 106 | 未保存确认 → `SkillLeaveDialog.tsx`                         | 返回、切文件、切范围、关闭的离开意图共用确认；取消确认继续编辑。                           |
| 112 | 导入 → `SkillInstaller.tsx`、`SkillImportPreview.tsx`       | 由真实目录选择/上传→校验预览→确认；不执行样本表单的假提交。无目录选择端口保留文件上传。    |
| 121 | 全分类 → `SkillCatalogPage.tsx`                             | 原型实际是“全部”加 13 个用途，共 14 个筛选按钮，不杜撰第 14 个用途。                       |
| 122 | 本地管理 → `SkillCatalogPage.tsx`、`SkillRemoveDialog.tsx`  | 保留现有按名称启停、删除后下层回显语义，不把“本地”误等于可删除。                           |
| 123 | 知识分类 → `SkillCatalogPage.tsx`                           | 分类由元数据声明；没有分类事实不根据正文猜测。                                             |
| 124 | 远程范围 → `SkillScopeState.tsx`                            | 图稿仍显示样本卡片；产品替换为未连接，不能回退本机卡片冒充远程。                           |
| 125 | 长文与来源 → `SkillReaderPage.tsx`                          | 文内目录从真实标题生成，不固定样本的六章；来源由同一资源身份产出。                         |
| 126 | 综合章节 → `SkillDocumentNavigation.tsx`                    | 定位真实存在的章节；不存在时保留正文并说明无法定位，不跳到假标题；百分比来自当前滚动几何。 |
| 127 | 学习引用确认 → `SkillReferenceDialog.tsx`                   | 目标由 S6 返回的可写定义生成，不预置样本人物；按钮措辞采用“添加到智能体”。                 |
| 128 | 学习引用完成 → `SkillReferenceDialog.tsx`、阅读页操作区     | 由 S6 持久化回执及重读判定，并关联具体目标与修订；不使用全局 learned 布尔值。              |

窄窗保持分类可换行、卡片单列、标题及动作可达；文件栏与正文仍分别导航和滚动，不用折叠隐藏整批资源。长路径允许视觉截断，但完整路径可经聚焦项查看。代码与宽表局部横向滚动，不撑宽窗口。键盘可完成页签、文件、章节、保存、确认及返回；Esc 只关闭最上层浮层并归还焦点。依赖 S1a 焦点、减少动态效果与降低透明原语，不新增动画系统。新加的冲突、草稿恢复和导入预览状态需在实现阶段补事前 UX 图片与记录，再写界面；本阶段没有把文字规格冒充图片初稿。

## 3. C08：公开技能目录与独立副本安装

### 3.1 Owner、作用域与持久化

Owner 为技能插件；平台不增加任何目录字段、技能路由或特判。公开指内容的来源属性，不等于联网或已认证。
离线来源在当前用户范围注册；当前工作区只作为本地列表上下文和副本安装目标，不改变公开来源的所有者。目录读取不创建会话或运行。

本轮拟支持“带索引的本地目录包”：根有 `catalog.json`、相对技能目录和真实主正文。用户经导入入口选择后，插件先复制、校验到自己的不可变快照区，后续阅读不依赖原文件夹仍在原地。来源选择/目录包识别和普通技能导入共用入口，预览明确区分两种输入。
无随发行提供的可核验目录时初始列表为空；不能自动拿所有已安装技能冒充公开技能。随发行目录是否提供由末节裁决，不阻塞本机目录包读取。

拟新增用户命名空间：`layout.user(uid).dataDir('skill-catalog')`，在本插件 manifest 的 storage 声明用途；其中 `sources.json` 是版本化来源索引、`snapshots/<digest>/` 是内容与来源清单。索引和事务文档走 DocStore，资源字节走插件自有目录；绝不拼 `users/<uid>`。未知版本或损坏文档显示失败，不以空列表掩盖。
用户副本继续经 T3 的 `dataDir('skills')`；工作区副本经当前用户的 `workspace.contextOf` 得到 `workspace.scope.dir` 后进入插件既有 `skills` 子目录。会话、运行不拥有副本。

### 3.2 数据形状（拟议 v1）

```ts
type SkillCategory =
  | 'integration'
  | 'automation'
  | 'research'
  | 'development'
  | 'productivity'
  | 'communication'
  | 'creative'
  | 'knowledge'
  | 'agent'
  | 'operations'
  | 'security'
  | 'finance'
  | 'life';
type SkillInstallScope = { kind: 'user' } | { kind: 'workspace'; workspaceId: string };
interface CatalogEntry {
  id: string;
  name: string;
  displayName: string;
  description?: string;
  directory: string;
  categories: SkillCategory[];
  author?: string;
  version?: string;
  updatedAt?: string;
  sourceUrl?: string;
}
interface CatalogDocument {
  version: 1;
  id: string;
  title: string;
  entries: CatalogEntry[];
}
interface PublishedSkillRef {
  sourceId: string;
  entryId: string;
  digest: string;
}
interface SkillCopyReceipt {
  version: 1;
  copyId: string;
  name: string;
  displayName: string;
  scope: SkillInstallScope;
  from: PublishedSkillRef;
  declaredVersion?: string;
  installedAt: string;
  operationId: string;
}
```

`directory` 只能是包根内相对目录；源 id 不能直接当磁盘路径。digest 由规范化相对文件路径和实际字节生成，不能信任包自报摘要；版本声明与内容摘要分开。author、version、更新时间、来源链接仅在索引真实提供且校验合法时显示；作者为来源声明，不能标成已认证。无外部服务不保存下载次数、不提供下载量排序或伪推荐分数；可用名称排序，元数据齐备时可按更新时间排序。未知用途不得猜测或丢掉整项：该项仍在全部中，未识别用途不生成新筛选按钮，并在来源预览报告。

索引注册只读取和复制，不运行脚本；包内脚本作为资源保存，阅读与克隆均不触发执行。技能名称、显示名、文件路径各自校验，不把中文显示名强制当目录名。

### 3.3 真实入口与公开 control（均为拟新增）

保留 manifest 的 `skills` route surface 与 `mountSkillSurface`，由其挂载新集合页。经 `PluginSurfaceClient.callControl` 调本插件：

| 方法                     | 输入 → 输出                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `skill.catalog.list`     | 当前来源、query、category、sort → 来源状态、条目及真实总数；返回资源引用而非绝对路径。                                                        |
| `skill.import.preview`   | 当前目录选择/上传句柄、候选范围 → 只读预览令牌、技能/目录来源类型、文件清单、警告和冲突；本轮新预览链按单份技能确认，不扩大既有批量入口语义。 |
| `skill.catalog.import`   | 预览令牌、operationId → 已注册来源及 digest；仅目录包，不安装可执行技能。                                                                     |
| `skill.copy.create`      | PublishedSkillRef、预览令牌、目标范围、显示名、operationId → SkillCopyReceipt 与本地资源身份。                                                |
| `skill.operation.status` | operationId → pending/committed/failed/cancelled 及可重读回执。                                                                               |

普通本地导入复用既有压缩包校验、上传限制和目录复制原语，新增预览后提交入口在本插件内适配；不得把 `skill.install-dir` 的即时安装调用当成预览。上传不超过 T4 的现有 256 MiB 限制，解包继续遵守已有展开限制。目录包也要同等限制，避免绕过上传限制。
目标 user 从 control 当前用户推导；参数不能指定别的 userId。无工作区上下文时只保留用户级导入与公开读取；若宿主连当前用户作用域也未提供，明确不可用，不偷偷降为跨用户全局目录。

### 3.4 状态、冲突、取消与崩溃

- 列表：unconfigured → loading → ready/empty/error；过滤后零结果另为 no-results，不混同未配置来源。远程选项在读取之前进入 C22。
- 来源导入：selected → validating → preview → committing → committed；任一步失败保留原来源索引，重试使用相同输入事实重新校验。注册新快照后原子改索引，索引是可见性提交点；崩溃留下未引用快照可在本插件后续维护时识别，不当作有效来源。
- 克隆：preview → copying → committing → committed；commit 前检查 scope/代、signal、预览 digest、名称占用。显示名可相同，`copyId` 与安装 `name` 必须独立；发现占用重新给出候选名供用户确认，绝不透传 `force:true` 或删除已有目标。
- T4 的既有 `swapIntoPlace` 不能直接承担“不覆盖”保证。新副本事务须在目标作用域内独占串行化并以排他目录创建取得名称；复制期间主正文不发布，其他资源和回执先就绪，最后原子发布主正文作为可发现提交点。副本目录中的事务标记记录 operationId 与归属；失败只清理本事务拥有且未提交的目录，不删除已有技能。
- 崩溃发生在主正文发布前：再次访问核对事务归属后清理或继续，目录不进技能列表。发布后回执丢失：由目录回执和实际 digest 重建 committed；不能因重复请求再造第二份。不得对未知来源残留目录做递归删除。
- 预览和复制可取消；提交点后返回真实 committed，不回报“已取消”。进程换代导致结果未知时用 operationId 重读，禁止直接重装。部分上传取消复用既有 abort；本轮目录复制也要接 signal。
- 成功后刷新真实本地列表与目录变更通知，打开回执指定的本地身份；没有实际刷新/读取结果，不能显示“已安装”。启停仍按名称、用户级生效，保留工作区→用户→预置叠加与删除下层回显。

### 3.5 验收用例

1. 真实临时目录包导入后删掉原目录，仍能列出、阅读与克隆同一 digest 的完整内容；没有来源时为空，不出现样本卡片。
2. 同名但不同来源或不同 digest 的资源不合并；分类/搜索交集正确，缺作者和版本不补默认值；无下载量排序。
3. clone 到 user 后同用户其他工作区可见，另一用户不可见；clone 到 workspace 只影响目标工作区；控制面拒绝跨用户句柄。
4. 名称冲突和两个并发确认均不覆盖已有目录字节；重复 operationId 返回同一 copyId；外部改变预览源导致 digest 不一致时必须重新预览。
5. 在复制和提交前注入失败/取消，列表中没有半份技能；提交后断开响应，再查状态得到原副本而非第二份。
6. 目录包/压缩包路径穿越、越界软链、非法索引版本拒绝；没有脚本或联网调用发生；原有技能保持逐字节不变。

## 4. C09：多文件阅读与主正文编辑

### 4.1 Owner、身份与存储

技能插件拥有文件列表、正文、编辑、草稿和阅读位置。宿主仅提供既有文件/作用域端口；平台不增加专属阅读页。参考 C1–C3 的文件惰性读取、原文与展示分离、受限写入；Topos 本轮只实现主正文编辑，不外推 Cindy 的所有文件编辑能力。

```ts
type SkillResourceRef =
  | { kind: 'catalog'; sourceId: string; entryId: string; digest: string }
  | { kind: 'local'; name: string; origin: 'workspace' | 'user' | 'builtin'; workspaceId?: string };
interface SkillFile {
  path: string;
  bytes: number;
  kind: 'markdown' | 'text' | 'unsupported';
}
interface SkillDocument {
  resource: SkillResourceRef;
  path: string;
  revision: string;
  body?: string;
  editable: boolean;
  unavailable?: 'too-large' | 'binary' | 'missing';
}
interface SkillReadingState {
  version: 1;
  resource: SkillResourceRef;
  path: string;
  revision: string;
  anchor?: string;
  offset: number;
}
interface SkillDraft {
  version: 1;
  resource: SkillResourceRef;
  path: string;
  baseRevision: string;
  body: string;
  updatedAt: string;
}
```

resource 必须由服务端解析到已注册来源/本地层，不接浏览器传入的绝对路径。catalog 以 digest 固定修订；local 不能只按 name 作为身份：工作区切换、用户层与工作区同名不能复用缓存或写错层。`workspaceId` 的归属仍由当前用户上下文验证。当前电脑范围仅列用户及预置来源，不混入已选工作区的覆盖层；当前工作区范围维持 T2 的有效来源叠加。
正文保留原文件及原大小写；revision 为文件原始字节摘要。原文读取不能用 T10 会剥 BOM 的 `docs.read` 冒充原始字节，需由文件读取层保留 BOM 与换行信息；未修改往返不得改变它们。草稿与阅读位置经当前用户 `userDataDocKey(uid, 'skills', …)` 写版本化 JSON，资源身份散列作为安全子键；工作区身份纳入散列。草稿不会写回技能源，也不会自动进入模型请求；不引入会话/运行副本。不用全局 localStorage 跨用户保存正文。

### 4.2 文件读取与限制

拟新增 `skill.document.list({resource})` 返回主文件、相对清单、能力和修订；`skill.document.read({resource,path})` 返回原文/revision/不可读原因；`skill.document.write({resource,path,baseRevision,body})` 只写已存在的可写本地主文件；草稿/位置各有本插件的 get/put/discard control。

- 从 T5 的同一来源目录解析身份；列举和读取统一 realpath 约束。拒绝绝对路径、NUL、盘符/UNC、跨平台分隔符混淆、越界 `..` 和指向根外的软链；递归列举也不沿越界目录软链走。支持文件路径不扩大到整个用户目录或工作区。
- 主文件按 T5 的实际文件名解析，不能固定拼写而新建另一份大小写变体。`dirOf` 缺席时仍可读主正文，文件清单只有主文件且说明支持文件不可用，不伪造空文件。
- 本轮文本读取/编辑上限拟为单文件 1 MiB；超过上限显示大小与不可在线阅读原因，不无声截断。二进制或无效文本列出但不可渲染/编辑。清单拟上限 2000 文件、深度 16；达到上限明确报告未完整列举，不返回误导的完整总数。上限是 Topos 方案，除 C3 的 1 MB 事实外不冒称 Cindy 行为。
- Markdown 复用 T7 的静态清洗；关闭原始 HTML 执行、脚本 URL、自动运行脚本和远程图片自动请求。相对文档链接在验证后切换同一资源内文件，章节链接只在当前正文定位；越界链接不可转成任意文件读取。
- 真实标题生成目录及重复标题的稳定锚点；不把代码块内的 `#` 当标题。文章、文件栏各自滚动；每个 resource/path/revision 保存位置。修订变化后重校验锚点并夹住合法 offset，不把旧位置静默套到别的文件。阅读百分比由正文滚动计算，无可滚动距离时不显示伪进度。

### 4.3 编辑、状态机与恢复

只读公开/预置、可写用户/工作区主正文是不同能力；支持文件只读。当前 UI 的 `write(workspaceId,name,body)` 和 T1 写路径不能直接复用为“编辑当前层”，必须新增精确身份写入路径，并保留旧调用契约不变。用户层被工作区同名遮蔽时说明实际生效来源，不能写完用户层却宣称当前工作区已经生效。

状态：reading → loading-raw → editing-clean → editing-dirty → saving → reading；另有 save-error、revision-conflict、draft-recovering。进入编辑取含 frontmatter 的原文，不从已经剥头的 Markdown 回填；保存后重新读取事实、刷新描述和缓存，不单凭本地 setState 宣称保存成功。

- 保存在资源独占锁内检查当前用户/作用域、可写层、现存主文件、realpath、baseRevision 和代中止信号，再走原子写；版本冲突保留草稿，不强制覆盖。两窗口同时编辑至少只能一份基于同一 revision 成功。
- 保存失败保留原文和草稿，允许重试；保存已提交但重读失败区分这两个事实，不能让用户误以为尚未保存后盲目覆盖。
- 编辑产生脏稿后异步保存到草稿文档并显示真实持久化状态；离开时先 flush。草稿写失败时不能声称已恢复保障，保留界面并提供重试/明确放弃。硬崩溃仅保证恢复最近一次已持久化草稿，不承诺最后一个尚未落盘字符。
- 返回、换文件、换来源/范围、关闭设置或卸载 surface 的离开意图依赖 S1a 的脏稿拦截原语；确认“放弃”才删除草稿并继续原意图；取消或 Esc 保持编辑。不能只拦页面内取消按钮。
- 重启再打开同一身份，发现草稿后提供恢复/放弃；baseRevision 已变化时进入冲突恢复，禁止自动覆盖文件。保存提交后删除草稿失败时，重启通过 baseRevision/已提交 revision 识别旧草稿，不把旧内容自动恢复到新文件。
- 切换文件/工作区时中止旧读取或忽略旧请求代结果；旧响应不能覆盖当前正文或来源头。用户切换时清空内存状态；无工作区端口只保留用户/公开身份能够完成的路径。

返回使用结构化白名单状态 `{tab,query,category,sort,scope,sourceId,scrollOffset,focusedResource}`，由 S1a 导航原语携带；不接受任意 `returnTo` URL。回目录恢复筛选、焦点与滚动；目标消失时回真实目录并解释，不打开同名别层。公开↔本地来源切换只能基于副本 receipt 建立关联，不能靠名字猜。

### 4.4 验收用例

1. 从真实集合进入支持文件再返回，条件与焦点恢复；切文件恢复各自位置；两个同名不同层文件绝不串文、串位置或串草稿。
2. 受限读取拒绝跨目录、软链逃逸和 Windows 路径变体；合法内嵌文件能读；主文档仍可在无 dirOf 时阅读。
3. 主文件大小写保持；编辑往返保留头信息和未修改字节；用户层保存只改用户层，工作区和预置原件摘要不变；支持文件/公开文件写入被服务端拒绝。
4. 两个写入者同 baseRevision 只有首个提交，第二个得到冲突且草稿保留；磁盘失败不截断旧正文；保存成功后重读失败仍可查询已提交修订。
5. 通过文件切换、返回和 surface 关闭触发离开确认；取消不丢稿，放弃不保存；重建组件/进程能恢复已落盘草稿，旧修订草稿不自动覆写新正文。
6. 大文件、二进制、清单超限分别报告真实限制；恶意 Markdown 不执行、不自动出网；合法相对链接只在该资源内导航。
7. 用可控延迟制造先后交错，旧文件/旧工作区响应不覆盖新身份；章节不存在和重复标题均能安全定位/回退，不用固定 sleep 验收。

## 5. C10：学习引用与克隆分离（技能端）

### 5.1 语义、owner 与作用域

“添加到智能体”保存固定来源修订的引用；不安装可编辑技能、不创建任务、不发送消息、不运行任何工具、不扩大授权。克隆由 C08 创建独立可编辑身份，与定义引用互不标记为完成。Cindy C1 的 `/learn` 草稿机制是对标证据，但其执行语义不适用于本轮 v6 的引用确认。

引用 owner 是 S6 的定义插件（当前触点为 `@topos/plugin-team`），内容和只读修订 owner 是技能插件。S4 只调用 peer，不直接改 AgentProfile、定义 JSON 或任何 S6 存储。用户级公开来源可在当前用户拥有的目标工作区引用；工作区本地内容若后续支持引用，不得流到其他工作区。本轮 127–128 只接固定公开来源，不扩大到所有本地来源。

### 5.2 与 S6 的拟议公开接口（需双方冻结）

以下名称为语义草案，不能当作 T8 已有 API：

| 方向    | 拟议方法与行为                                                                                                                                                                          |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S4 → S6 | `definition.references.targets({workspaceId,kind:'skill'})` → 当前用户可写且支持引用的 targetId、displayName、definitionRevision、已有引用；远程和不支持的运行方式不列为可提交目标。    |
| S4 → S6 | `definition.references.add({workspaceId,targetId,expectedDefinitionRevision,reference,operationId})` → 持久化 referenceId、definitionRevision、added/already-present。                  |
| S4 → S6 | `definition.references.remove({workspaceId,targetId,referenceId,expectedDefinitionRevision,operationId})` → 移除回执；仅撤销本次对应引用，不覆盖整个定义。                              |
| S4 → S6 | `definition.references.list({workspaceId,targetId})` → 重读事实，用于完成态、取消后核对及重启恢复。                                                                                     |
| S6 → S4 | `skill.reference.resolve({sourceId,entryId,digest,path?})` → 同用户的不可变正文或指定支持文件内容、修订及相对文件清单；仅 peer 可调用，固定摘要缺失时失败，不取最新或回退同名本地内容。 |

`reference = {version:1,kind:'skill',providerId,sourceId,entryId,digest,displayName,declaredVersion?}`。providerId 由技能插件产出，不由用户输入；S6 可按提供方路由，不在平台硬编码。S6 独占定义引用数组与 operationId 的持久化格式/位置；S4 不重复存一份 authoritative learned 状态。S4 只在自己的命名空间保存可重试请求标识及不可变内容快照。

S4 在 manifest 声明对 S6 的可选 peer 依赖，`required:false`，保证 S6 缺席不阻断目录和克隆；不因仅 `peers.call` 新增 TypeScript 包依赖或改 lockfile。S6 如需运行期解析固定来源，须在其 manifest 声明对 S4 的可选依赖；不能加成互相 required。方法声明在各自 `declares.controls`；解析端标成 peer-only。解析采用 S6 所拥有的公开生命周期/peers 上下文，不把插件知识塞进 host/core。

S6 应在真正使用定义构造新运行输入时解析固定引用并形成运行快照，内容进入模型前仍走已有持久化链；已有运行不热改。引用缺失、digest 变更或提供方缺席必须可见，不可以仍展示“已添加即可使用”。支持文件同样固定到该快照，经 peer 的相对 path 按需取内容，S6 不读 S4 的目录或文件绝对路径。对外内容仍遵守 C09 大小及路径限制，不能把支持文件可读扩大为脚本可执行授权。若 S6 暂不能把该快照贯穿到实际运行，127–128 不能声称 Wire 完成，此为末节裁决点。

### 5.3 状态、失败、撤销与恢复

状态：idle → loading-targets → choosing → submitting → linked；另有 unavailable/no-target/conflict/error/unknown。完成态按 targetId + PublishedSkillRef 判定；已添加到甲不代表乙已添加；某一 digest 已添加不代表未来版本已添加。

- 打开确认前核对快照可读，提交时目标仍属于当前用户及工作区且可写；definitionRevision 冲突重新读取，保留所选目标与来源，不以整个旧档案覆写。
- 同目标同来源同 digest 幂等；operationId 用于断连后重查。S6 未成功提交时不显示 linked；同一引用已经存在时不制造重复项。
- 提交前取消不写定义；提交后取消只能等待真实结果或查询结果，再经 remove 撤销，不能用取消请求承诺跨进程回滚。目标删除、工作区切换、插件排空中止时处理 unknown，不把晚到回执显示到新目标。
- 撤销只移除定义引用，不删除公开快照或任何已创建的本地副本；已在运行中的输入快照保持事实不变。公开来源更换版本不会自动迁移已有引用；本轮不提供破坏固定引用的快照清理功能。
- S6 或 peers 缺席时显示该动作不可用及真实原因，保留公开阅读和克隆；没有可写目标则为空态，不造默认 Agent，不自动帮用户创建定义。可执行的指路依赖 S1a 的贡献导航取得，不能硬编码一个未挂载页面。

### 5.4 验收用例

1. 从阅读页添加真实目标，S6 重读后恰有一条固定来源引用；没有新增技能目录、任务、消息或工具执行；重开阅读页仍能判定具体目标已关联。
2. 相同 reference/operationId 重复提交不重复；换目标或换 digest 不误判已添加；错误目标/跨用户/跨工作区引用被拒绝。
3. 修改公开源、克隆后修改副本，都不改变已有固定引用；定义下一次运行使用旧 digest 对应内容，已有运行不变。
4. 模拟 peer 缺席/排空、目标被删除、定义并发修改和响应丢失，均不得显示假成功；重查已提交请求得到同一 referenceId。
5. 撤销只移除那一条引用，其他定义字段、其他引用与本地副本字节不变；源不可读时不偷偷按名称加载另一份。

## 6. C22：远程设备范围未连接态（仅场景 124）

技能端只拥有范围选择的呈现与路由草稿；连接能力与配置 owner 是 S9 的宿主侧远程设置。本片不创建远程设备表、不保存凭据、不读 S9 私有配置。参考 Cindy `renderer/features/skillhub/remoteSkillsClient.ts` 与 `RemoteSkillsPage.tsx` 的独立远程路径组织；本片没有因此获得其传输能力。

拟议最小形状为 `{kind:'remote',status:'unconnected',reason:'provider-unavailable'}`，不包含虚构 deviceId、在线状态或远程资源数量。选择是当前 surface 的导航状态；如恢复范围偏好，仅使用 C09 的当前用户阅读/列表状态文档，不写远程服务状态。
真实入口是集合页范围控件。local → remote-unconnected 时立刻隔离本机列表、缓存与在途回包；保持搜索和分类用于返回本机，不调用 `skill.list` 冒充远程请求。不呈现远程安装、编辑、引用成功或可用设备。返回本机重新按原上下文读取。
没有连接事务，无需取消远程作业；关闭或崩溃后恢复最多回到同一未连接态，不恢复“连接成功”。若 S9 已贡献真实远程设置导航，可提供前往配置入口；否则只提供返回当前电脑，不摆无效连接按钮。S9 尚未就绪不阻塞本机目录。

验收：选择远程后资源区不存在本机条目，查询次数不增加为伪远程调用；晚到本机响应不能填入远程范围；返回本机恢复原筛选与真实条目；刷新或重启后无虚构设备或成功回执。

## 7. 实现计划（下一阶段，经审阅后执行）

按 Red → Green → Refactor → Wire 排序；只列 S4 文件。下表新增源文件的行为测试放同包 `test/` 镜像目录，import 使用 `@/`。静态组件布局不新建表现层断言；作用域、持久化、取消及公开契约用核心 Vitest。不得借已有存量豁免突破单文件 500 行。

| 顺序 | 阶段与结果                                                                                                             | 文件计划                                                                                                                                                                                                                                                                                                                                                        |
| ---- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Red：冻结目录身份、来源解析、用途筛选、路径边界、主文件 revision 与精确层写入的失败用例。                              | 新增 `test/catalog-schema.test.ts`、`test/catalog-source.test.ts`、`test/document-files.test.ts`、`test/document-write.test.ts`、`test/reader-state.test.ts`。                                                                                                                                                                                                  |
| 2    | Green：本机目录包及不可变快照可读，公开/本地身份不串；安全列举、文本读取、主正文 CAS 写入。                            | 新增 `src/catalog-schema.ts`、`catalog-source.ts`、`catalog-control.ts`、`resource-ref.ts`、`document-files.ts`、`document-write.ts`、`document-control.ts`、`reader-state.ts`；修改 `src/control.ts`、`browser.ts` 和本插件 `package.json` 声明。                                                                                                              |
| 3    | Red：副本冲突、并发占用、预览变更、取消及提交前后崩溃恢复。                                                            | 新增 `test/copy-install.test.ts`、`test/copy-transaction.test.ts`、`test/import-preview.test.ts`；复用现有压缩包/上传用例。                                                                                                                                                                                                                                     |
| 4    | Green：导入预览、独立副本 receipt、可查询事务；收窄复用已有复制/解包逻辑。                                             | 新增 `src/import-preview.ts`、`copy-install.ts`、`copy-transaction.ts`、`copy-control.ts`；按实际复用需要局部修改 `src/install.ts`、`archive-upload.ts`，不重写旧安装策略。                                                                                                                                                                                     |
| 5    | Red → Green：对 S6 冻结后的 peer 契约，先验证缺席、幂等、冲突、撤销、结果未知。                                        | 新增 `test/reference-control.test.ts`、`test/reference-resolver.test.ts`、`src/reference-control.ts`、`reference-resolver.ts`；修改 `src/control.ts`、本插件 `package.json` 的可选依赖与 controls。S6 文件只交接口需求。                                                                                                                                        |
| 6    | Refactor：把来源/路径/修订判定集中复用，保持 T2/T3 的既有行为；准备新状态的事前 UX 图片。                              | 调整上述新增模块；`src/surface/skill-model.ts`、`skill-surface-service.ts` 拆薄；图片与补充设计在后续授权阶段落盘，不在本阶段补写其他文件。                                                                                                                                                                                                                     |
| 7    | Wire：真实 surface 挂载集合/阅读/编辑/导入/引用；依赖 S1a 原语，旧模态主路径退役，原有启停、移除和新任务使用路径保留。 | 修改 `src/surface/{standalone.tsx,SkillInstaller.tsx,SkillCard.tsx,SkillTabs.tsx,SkillDetail.tsx,SkillRemoveDialog.tsx,skill-surface-service.ts,skill-markdown-body.tsx}` 及局部样式；新增场景表中的页面、导航、编辑与确认组件；复杂逻辑另放 `surface/reader-model.ts`、`catalog-state.ts`、`reference-model.ts`；入口仍为 `surface/embedded.ts`、`entry.tsx`。 |
| 8    | Wire 验收：真实入口→control→存储→重读；保留作用域与代取消；检查运行是否真正消费固定引用。                              | 修改 `test/catalog-wiring.test.ts`、`management-state-control.test.ts`、`surface/standalone-cancellation.test.tsx`，按新增模块补对应契约用例；与 S6 汇聚固定引用运行证据。                                                                                                                                                                                      |

不碰：S1 的 `topos-app` 组合/导航注册、`topos-ui` 集合壳/阅读原语、token 与全局样式；S3 模型；S5 插件目录；S6 的定义档案、运行装配及 manifest；S7 外观/偏好；S8 存储清理；S9 远程设置；任何 `topos-core/host/cli/desktop` 专属知识或协议改动。S4 只交导出及接口需求，由对应 owner 接线。若现有公开原语不足，先交指挥裁决，不侵入其他切片。

下一阶段验证命令按实际改动文件选择：`pnpm --filter @topos/plugin-skill exec vitest run <相关 test 文件>`、`pnpm --filter @topos/plugin-skill typecheck`、`pnpm --filter @topos/plugin-skill lint`。新增核心逻辑执行一次能破坏目标行为的变异并记录失败数，再逐字节还原；不跑全仓测试。跨插件真实运行与 BDD 的共享文件由指挥/S6 汇聚后执行，不由 S4 越权修改。

人工/真机验收覆盖全部 22 场景亮暗、580px 窄窗、长文位置、键盘/读屏、两窗口冲突、surface 卸载和重启草稿恢复；macOS 与 Windows 的背景、减少动态效果、降低透明和焦点由真机验证。浏览器图稿核对不替代这些证据。

## 8. 本阶段核对与限制

- 只读查看规则、源码、原型与图片；已运行 Sumi `task`、`context` 与 Impeccable context。Sumi 输出“读取回执未记录”，原因是共享 Git 元数据目录写入被沙箱拒绝；未修改权限、依赖或配置。按开发指令读取 `instructions boundary`，未运行任何确认命令。
- 未运行测试、构建、`boundary confirm`、`run check`，不声称产品行为已验证。当前规格未新增或修改任何公共产品接口，§3–5 全为下一阶段拟议接口。
- 当前尚无 `slices/s1-interfaces.md` 或 S6 能力规格可读；因此使用原语依赖和语义接口提案，没有冒充已冻结导出名。未单独写 `slices/s4.md`，遵守本阶段唯一文件输出边界。
- Impeccable context 报本插件缺 PRODUCT.md/DESIGN.md；本任务已有用户指定的完整 v6 设计权威且只准写本文，因此不另建产品设计文件，不开展访谈或重新设计。

## 9. 待指挥裁决

1. **离线公开目录首发内容与来源格式**：推荐批准本地 `catalog.json` 目录包读取和用户级快照；没有可核验发行资产时默认空态。若要求首发即有公开内容，请由指挥提供可分发资产、来源和许可，再生成真实索引；不能把 v6 样本搬入产品。本决定影响 §3 的导入识别与资产清单。
2. **S4↔S6 固定引用契约与运行消费**：推荐采用 §5 的固定 digest、幂等 add/list/remove、peer-only resolve，并由 S6 明确将引用接入新运行输入的实际路径；两个方向均为可选依赖。若 S6 只能保存展示字段，127–128 应列未完成，不能把存了 JSON 当成可用能力。方法命名、响应版本及支持的目标运行方式需双方冻结。
3. **阅读/编辑限制**：推荐本轮 1 MiB 单文本、2000 文件、深度 16，超限显示真实不可用原因，支持文件只读；这是资源保护策略，不是已存在的 Topos 约束。若业务要求更大文件，先确认读取分页/虚拟化范围，避免静默截断。
4. **S1a 的离开拦截与导航状态**：推荐 S1a 公开支持 surface 脏稿离开守卫、白名单返回状态与焦点归还，S4 只交守卫回调及自有状态；若 S1a 不含该端口，需由 S1a 补接口后再接编辑关闭链，S4 不另造全局路由壳。

## fix-small：公开详情接线事前约定（2026-11-28）

沿用 R12d 2026-11-27 已有结构稿，适用场景 037 的公开技能阅读与安装抽屉；不改变布局、主题和权限范围。
![复用 R12d 窄窗结构稿](../../slices/r12d-design/light-430.png)
亮暗及宽窗沿用 slices/r12d-design/{light,dark}-{1080,430}.png。设计源为该目录既有结构稿；这些图片不是产品运行证据。

卡片进入抽屉后并行读取真实详情与版本列表，详情的当前版本优先于列表快照；随后经现有 preview 下载校验该版本，读取 SKILL.md 与文件清单。detail 仅返回元数据，不伪称它返回包正文。选择版本后重新预览，只允许安装当前已校验的预览凭据。读取期间不提供安装，失败显示原因及重试；历史版本读取失败保留当前版本预览与重试入口。关闭后忽略在途回包，不改变用户/工作区范围。键盘、亮暗、窄窗与长正文沿用现有 Drawer/Select/Markdown 的组件行为，需指挥真机复核。本段记录在本次界面接线修改前；按用户要求不提交，无法提供独立设计提交。

### hotfix-r16 修复约定

实施前结构稿：[亮色](../../assets/hotfix-r16/light.png)、[暗色](../../assets/hotfix-r16/dark.png)。来源分段、单分类与600px详情遵循 design.md 的 hotfix-r16 约定；仅以真实来源响应生成数据，frontmatter 从 Markdown 正文移除并展示为元数据，长代码保持可横向滚动。

## 热修：腾讯技能详情错误态（043/125，v1，2026-11-28）

![事前局部设计初稿](../../assets/fix-tencent-detail/layout-draft.png)

设计源为同目录 draft.py，状态：初稿。覆盖公开条目详情失败分支：页头保留名称与来源，中段显示已知简介及唯一错误说明，页脚提供重试及取消；成功预览前不可安装。详情失败、预览失败都保留已知信息；重试成功才展示文件与安装入口。亮暗主题、窄窗、长摘要、Esc 与焦点返回沿用 R18，需真机复核。身份及参数约定见 design.md 热修小节。
