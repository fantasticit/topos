# S6 阶段 A 实施回执

日期：2026-11-26。范围：不依赖 S1a 的公开契约、插件数据层、后台消费与 Vitest；界面未改版，未提交或推送，未改锁文件。依据 design.md「spec 待裁决的裁决」，通用终态接口由 S6 实现，C10 方法名以 S6 spec 为准，来源字段兼容 S4 spec §5。

## 已实施能力及真实接线

### 通用运行终态

- `packages/topos-plugin-node-api/src/input-outcome.ts`：保留原 seen/settled/text/attachments，增补可选 status、runId、settledAt、interruptedBy。status 保留运行时原值，不把所有非成功合并；旧日志无时间不编时间。
- `packages/topos-host/src/input-terminals.ts`：读取当前用户显式工作区的持久日志，以每会话 seq 游标分页。支持首次取当前边界、重启后续读、追加后的续读、中止与工作区不匹配拒绝；日志缩短报错，不静默跳过。
- `createPluginAgentAccess` 已提供 readTerminals；control 与后台上下文沿既有平台构造取得同一端口，不新建插件专属平台 RPC。
- 协议次版本由 2.2 增补为 2.3，主版本不变；汇聚时与 S9 的次版本增补合并。CLI 当前没有同形 PluginAgentAccess 桥，本次未虚构 CLI 能力；消费者必须处理可选端口缺席。

公共类型导入路径：`@topos/plugin-node-api`，包括 PlatformInputOutcome、PlatformTerminalCursor、PlatformRunTerminal、PlatformTerminalQuery、PlatformTerminalPage。实际调用走 `context.agent`：

```ts
agent.readInputOutcome(workspaceId, sessionId, inputId): Promise<PlatformInputOutcome>
agent.readTerminals?({ workspaceId, cursor?, limit?, from?, signal? }): Promise<PlatformTerminalPage>
```

`from` 为 start/latest；latest 只返回边界，不发历史结果。limit 默认 100、范围 1–1000。cursor 为 `{version:1,workspaceId,positions:Record<sessionId,seq>}`；page 为 `{terminals,cursor,hasMore}`。消费者仅在整页处理并持久化成功后保存 cursor；读取本身不替消费者确认。terminal 含 workspaceId/sessionId/seq/runId/status，以及可选 inputId/settledAt/interruptedBy，不含正文或附件。

### C10 定义引用端

- 四个 controls 已进入所属插件 manifest 与 plugin.ts 注册；add 标记 peer-only。来源插件为可选依赖，无新增静态 workspace 依赖。
- 引用在 `scope.paths.dataDir('teams')/definition-references/<definitionId>.json` 独立原子保存；定义保存/删除与引用变更共用互斥，支持 expectedRevision、幂等 add/remove、取消、冲突与删除重建清理。普通档案保存不会丢引用。
- 目标限可编辑、自建、内置 runtime，排除同名团队遮蔽的档案；不扩大模型、工具或文件权限。外部 runtime 继续走原接管结果，不因残留引用读取来源。
- 新增每代、按用户持有平台 peer 的后台服务。真实 `teamSummonProvider.resolve` 调用固定来源解析器，再将正文交既有 persona/system-prompt 封存链；不另拼未记录的模型请求。来源缺席、摘要不符、内容超限会阻止该引用被静默应用。

公开类型导入路径：`@topos/plugin-team/definition-reference`，导出 DefinitionSkillReference、DefinitionReferences、PublishedDefinitionSkillReference、ResolvedDefinitionSkill。S4 纯 peer 调用无需添加静态包依赖：

```ts
peers.call('@topos/plugin-team', 'team.references.targets', { workspaceId });
// → {targets:[{definitionId,displayName,writable,revision}]}
peers.call('@topos/plugin-team', 'team.references.read', { workspaceId, definitionId });
// → DefinitionReferences
peers.call('@topos/plugin-team', 'team.references.add', {
  workspaceId,
  definitionId,
  expectedRevision,
  reference,
});
// → {changed,document:DefinitionReferences}
peers.call('@topos/plugin-team', 'team.references.remove', {
  workspaceId,
  definitionId,
  expectedRevision,
  referenceId,
});
// → {changed,document:DefinitionReferences}
```

reference 接受 S6 的规范来源字段，也接受 S4 的公开形状 `{version:1,kind:'skill',providerId,sourceId,entryId,digest,displayName,declaredVersion?}`。后者规范化为当前用户来源，声明版本存入内容 version（不存在为 null），不会把协议版本 1 当内容版本。referenceId 由 owner 计算，addedAt 取 owner 时钟。重复同内容返回 changed=false；真实变更必须匹配 expectedRevision，同身份新摘要不隐式升级。

S6 消费 S4 的最小适配点位于 `src/node/definition-reference-runtime.ts`：调用 `skill.reference.resolve({sourceId,entryId,digest})`，当前期望 `{body:string,digest:string}`。这是消费约定与受控 peer 已验证，**不是 S4 真实解析器已经合入的声明**。S4 若以 revision 字段返回摘要，需要在双方汇聚时对齐该适配点，不另造来源能力。

### C19 渠道摘要

- 新增 `connector.summary.list/save/remove` 并接到真实渠道后台实例，策略保存、公开终态读取、outbox 入队、适配器发送与来源回执已用受控适配器贯通。
- 策略默认关闭，显式选择工作区及已存在的绑定目标；启用检查发送授权、适配器、凭据和健康状态。首次启用取 latest 边界，不重发历史；停用/删除注销未发队列，发送前重新校验策略。
- 摘要只取结构化状态及可用的真实结束时间；取消/中断不冒充完成/失败，不取正文、任务标题、附件、路径或原始错误。来源元数据白名单与 outbox 同次持久化，稳定投递身份按用户/策略/工作区/会话/input（缺省 run）去重。
- outbox 成功而游标写失败时可安全重放；sending 崩溃恢复为 uncertain，不自动重发。目标不可用、终态读取失败等留 issue 并保留游标，其余策略可以继续。accepted 只表示适配器接受，不表示已读。
- 保留旧 delivery.register/cancel 的正文投递，不静默迁移。新摘要使用通用工作区终态流，因此没有再增加 spec 中为旧端口准备的独立 summary.register/cancel 观察表，也无需修改自动化 dispatch；自动化真实运行日志由同一公开流覆盖，避免两套输入来源。
- `engine-receive.ts`、`pending-results.ts` 是从原大文件抽出的原有收件/正文投递职责，原因是加入接线后触及 max-lines；既有相关用例继续验证，无守卫或复杂度豁免放宽。

渠道界面阶段经现有插件 control 桥调用：

```ts
connector.summary.list({});
// → {policies:SummaryPolicy[],available:boolean}
connector.summary.save({ id, expectedRevision, workspaceId, bindingId, enabled, events });
// → SummaryPolicy
connector.summary.remove({ id, expectedRevision });
// → {removed:boolean}
```

events 为 completed/failed 的数组；content 固定 status-only，revision、时刻和 cursor 由后端维护，不能由客户端覆盖。available 只表达宿主是否提供可恢复读取，不等于渠道已连接；连接事实仍读已有渠道目录。策略文档为当前用户 `userDataDocKey(...,'connectors','summary-policies.json')` 下版本化 JSON；策略携带自己的 cursor 与可选 issue。凭据仍走旧凭据链。内部实现可从所属包 `src/summary-policy.ts` 导入 createSummaryService，跨片不应深引该内部模块。

## 验证证据

先运行已授权 boundary confirm；命令和编辑钩子的会话标识不一致导致源码写入被拒，核对 Sumi session-env/contextSession 后以显式线程与 change 参数关联同一边界，随后放行；未修改钩子。boundary 命令产生的重复 design.md 内容已还原，本片不改公共裁决文档。

Red：输入结果投影新增终态断言时 3 条失败；引用端、摘要端在新增模块缺席时用例收集失败。随后完成 Green 与真实入口接线；引用并发行为的区分力另由下述变异确认，不把收集失败当作行为验证。

| 命令                                                                                                                                                                                                                                                                                                                                                        | 结果                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm --filter @topos/plugin-node-api exec vitest run test/input-outcome.test.ts`                                                                                                                                                                                                                                                                           | 3 通过                                                                                          |
| `pnpm --filter @topos/host exec vitest run test/input-terminals.test.ts test/plugin-agent-access.test.ts -t '分页\|提交时\|会话、待处理'`                                                                                                                                                                                                                   | 3 通过；1 条不匹配筛选未运行                                                                    |
| `pnpm --filter @topos/core exec vitest run test/protocol/version.test.ts test/protocol/increments.test.ts`                                                                                                                                                                                                                                                  | 29 通过                                                                                         |
| `pnpm --filter @topos/plugin-team exec vitest run test/node/definition-reference-control.test.ts test/node/definition-reference-runtime.test.ts test/node/agent-control.test.ts test/agent-control.test.ts test/node/summon-catalog.test.ts test/plugin-entry.test.ts`                                                                                      | 31 通过                                                                                         |
| `pnpm --filter @topos/plugin-assistant-channels exec vitest run test/summary-policy.test.ts test/channel-runtime.test.ts test/engine.test.ts test/delivery-control.test.ts test/plugin-entry.test.ts`                                                                                                                                                       | 33 通过                                                                                         |
| `pnpm --filter @topos/plugin-acceptance exec vitest run test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts test/package/plugin-no-platform-layout.test.ts test/package/plugin-cross-package-boundary.test.ts test/package/bundled-manifest-contract.test.ts test/package/platform-test-tree-isolation.test.ts` | 58 通过；仅本次公共接口/清单相关守卫                                                            |
| `pnpm --filter <包名> typecheck` 与 `pnpm --filter <包名> lint`                                                                                                                                                                                                                                                                                             | core、host、plugin-node-api、plugin-team、plugin-assistant-channels 五包均退出 0                |
| `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`                                                                                                                                                                                                                                                                                               | delta 通过，代码检查回执 `r20261126154939523-bd3649`；仅两条 manifest control 变更 info，无失败 |
| `git diff --check`                                                                                                                                                                                                                                                                                                                                          | 退出 0                                                                                          |

缺工作区产物时按依赖构建了 core、plugin-contract、plugin-node-api、plugin-work、plugin-runtime、doctor、experts、model-catalog；均成功，未运行全仓构建或测试。宿主原先 withHost 夹具因沙箱不允许监听端口而失败；新游标测试改用真实本地工作区/日志及窄 host 端口，未跳过游标行为。旧 withHost 结果用例的新增字段预期已更新，但该整机启动路径本机未重验，不声称全宿主启动已通过。

### 变异检验

- 文件：`packages/topos-plugin-team/src/node/definition-reference-control.ts`。
- 变异：将 `params.expectedRevision !== document.revision` 临时替换为 false。
- 命令：`pnpm --filter @topos/plugin-team exec vitest run test/node/definition-reference-control.test.ts`。
- 结果：当时文件共 3 条用例，1 失败、2 通过；并发两次写均成功被断言识别。之后新增来源形状用例，最终该文件 4 条全部通过。
- finally 逐字节还原并复核 SHA-256：`7b32c570c9edc65cad72727ba463d5de6c84df3928bef5aebad7df97db0d6505`。

## 留给界面阶段与汇聚的工作

- 场景 48/49、58/100、59、141 的 v6 界面仍全部留待 S1a：列表详情、创建/编辑表单、定义引用呈现、日历编排、消息渠道设置与失败/空态。现有自动化调度和日历数据机制不重写；本片未修改 S9 诊断子树。
- S4 来源解析器尚未合入：固定主正文的消费接缝已实现并用受控 peer 验证；真实 S4↔S6、会话事实封存的完整联调，以及固定快照支持文件的运行期按需读取仍未验收。127–128 不能据本回执宣称整体 Wire 完成。
- 未新增定义世代；应用外手工替换同 id 档案的身份识别不在保证内。正常应用内删除重建已清理引用。跨文件定义保存/删除也不是整体事务，失败需重读真实状态。
- 终态读取仍按日志扫描，分页约束返回量，不承诺大规模日志下恒定代价；日志清理造成 cursor 超前会拒绝，需要显式停用并重新启用策略取得新边界，不自动跳过事实。
- 未做第三方真实授权/投递，也未做亮暗、窄窗、减少透明/动态、焦点与原生材质真机验收。后续按既有图稿和 S1a 原语验证；当前没有其他需要改变产品边界的新裁决。
