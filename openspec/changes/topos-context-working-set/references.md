# 上下文管理设计依据

核对日期：2026-11-24。外部代码是特定版本的静态证据，不代表已运行其真实模型流程，也不直接证明本方案的性能收益。

## Topos 当前实现

基线提交：`76b54dbee9622bef9e8e22b5dbdb903d765408e2`。下列相对链接用于找到真实落点，实施前应重新核对差异。

| 文件                                                                                | 支撑的事实                                           |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [会话日志](../../../packages/topos-core/src/session/log.ts)                         | 事实只追加，原始历史与模型投影分离                   |
| [消息投影](../../../packages/topos-core/src/session/derive.ts)                      | 前缀替换和槽位替换，摘要排在幸存者之前               |
| [投影契约](../../../packages/topos-core/src/protocol/projection-materialization.ts) | 当前没有任意来源块的稀疏编辑操作                     |
| [请求装配](../../../packages/topos-core/src/session/request.ts)                     | 重新读取日志验证模型可见内容并封印请求               |
| [窗口控制](../../../packages/topos-core/src/loop/window.ts)                         | 预留输出和工具定义开销、选择请求历史、进一步缩短结果 |
| [历史选择](../../../packages/topos-core/src/loop/history.ts)                        | 按预算省略旧完整工具事务，未知窗口超限时另有机械裁剪 |
| [自动摘要](../../../packages/topos-plugin-context/src/auto-compact.ts)              | 默认 80% 触发、近期条数和 token 两个保留约束         |
| [摘要生成](../../../packages/topos-plugin-context/src/compact.ts)                   | 输入来自投影，旧摘要可能参与新摘要生成               |
| [输出转存](../../../packages/topos-plugin-context/src/spill-policy.ts)              | 默认 30000 字符、对象引用和回读提示                  |
| [运行贡献](../../../packages/topos-plugin-context/src/run-contribution.ts)          | 有效窗口与宿主授权共同决定自动改写                   |
| [CLI 装配](../../../packages/topos-cli/src/commands/runtime-capabilities.ts)        | 当前不授权自动摘要                                   |
| [桌面配置](../../../packages/topos-host/src/desktop-config.ts)                      | 自动摘要开关默认允许                                 |

基础设计 §7 与旧上下文规格明确允许摘要覆盖旧摘要。本提案拟改变该行为，尚未修改原裁决。记忆仓储和命名槽遵循 [可审计记忆设计](../topos-memory-context/design.md)，不能按更早基础文档中的旧存储路径实施。

## 历史故障与契约消费者

- [candidateSeqOf 注释](../../../packages/topos-plugin-context/src/auto-compact.ts)：旧切点小于摘要序号时，两份重叠、倒序摘要各带下一步，造成重复复述；现实现用候选最大序号吸收旧摘要。新方案以历史摘要无活动待办、覆盖不重复、B 层唯一状态共同防复发。
- [maskBoundaryOf](../../../packages/topos-core/src/session/derive.ts) 经 [公开扩展面](../../../packages/topos-core/src/extension/index.ts) 导出；[记忆游标](../../../packages/topos-plugin-memory/src/runtime.ts) 和 [工作视图](../../../packages/topos-plugin-work/src/view.ts) 依赖单调前缀判断幂等注入。新原语及迁移见 design §12.1。[上下文事件](../../../packages/topos-plugin-context/src/events.ts) 是前缀替换的生产者，不是直接调用者。
- [孤儿压缩](../../../packages/topos-plugin-context/src/lock.ts)：`summaryWritten: true` 的摘要已经投影生效，补 `abandoned` 只关锁。新提交语义不能反向套用到这种 v2 记录。
- [版本规则](../../../packages/topos-core/src/protocol/version.ts)：次版本差异一律接受；这不等于新优化必须断代，旧端安全忽略后回到旧基线也是待验证的兼容选择。第四稿继续撤回强制断代裁决，产品边界和技术验证见 compatibility.md。
- [indexInline](../../../packages/topos-core/src/session/projection-materialization.ts)：未知内联判定不是直接回退，而是抛冲突；[对应现有用例](../../../packages/topos-core/test/session/projection-materialization.test.ts) 明确验证 fail-closed。第二轮评审 R1 对 `modelProjectionOf` 的推论漏了该调用层，不能照抄成已证明的兼容行为。
- 输出预算基线提交 `1b0527aa7ac6def0d45a30e321371351db533789` 引入窗口控制，后续 `323a0f506` 修改并行分配。以当前 `window.ts` 为准。前者提交说明记录过 180 次真实仓库对照，但本次未取得逐次原始回执，不能把该说明当作新额度的性能证明。

## 第三轮兼容路径核对

- [codec.ts](../../../packages/topos-core/src/protocol/codec.ts) 的 `normalizeFrame`/`wireFrameOf` 只处理线上帧；未知通知可经 `$unknown` 保留和还原，不能据此推导日志读盘必定兼容。
- [segment-file.ts](../../../packages/topos-core/src/store/local/segment-file.ts) 的 `decodeLine` 读 JSON 记录，不经协议 codec；[model-visible.ts](../../../packages/topos-core/src/session/model-visible.ts) 对非 extension 使用 `event.type` 作键，[derive.ts](../../../packages/topos-core/src/session/derive.ts) 在没有投影器时跳过模型展示。新的通用类型归 core，不复用插件命名空间。
- [日志发布](../../../packages/topos-core/src/session/log.ts) 包含投影/展示物化及封存事实检查；[请求装配](../../../packages/topos-core/src/session/request.ts) 重读日志后由 [invariant.ts](../../../packages/topos-core/src/session/invariant.ts) 复核消息出身、内容与封印。候选仍必须用真实旧构建贯穿这些路径。
- [replay.ts](../../../packages/topos-core/src/session/replay.ts) 对未知 core 类型默认生成 notice；模型跳过不等于旧界面完全无显示，真实升级验证要观察呈现。
- 本轮运行 `test/protocol/codec.test.ts`、`test/session/invariant.test.ts`、`test/session/projection-materialization.test.ts`：3 文件 44 用例通过，只证明既有守卫，不证明尚未实现的新 core 事件或跨版本候选已通过。

## Claude Code 静态参照

[官方 2.1.59 发行包](https://registry.npmjs.org/@anthropic-ai/claude-code/-/claude-code-2.1.59.tgz) 的静态观察显示旧工具结果可转存后以引用替换，并调整相关读取状态；仅作机制参照，不外推为本机 2.1.331 或最新版行为，也不作为本方案参数和性能的依据。

## 当前官方文档

- [Claude Code 上下文生命周期](https://code.claude.com/docs/en/context-window)：指令、技能、记忆和近期文件有不同恢复方式；支持分类管理的方向，不证明 Topos 已接通这些行为。
- [Claude context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing)：工具结果清理可配置近期保护、排除项和最低回收量；API 服务端行为不等于每版 CLI 的实现。
- [Claude Tool Search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)：工具定义按需加载；不要求 Topos 绑定该供应商接口。
- [Claude 提示词缓存](https://code.claude.com/docs/en/prompt-caching)：历史前缀变化影响缓存，支持批量编辑而非每步重排的取舍。

## 其他公开实现

| 实现与固定版本                                      | 核对位置                                                                                                                                                                                                                                                           | 借鉴和限制                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Codex `e5c2440d5e9a2c39a9c7c989c4cf18a2509fb5ea`    | [history.rs](https://github.com/openai/codex/blob/e5c2440d5e9a2c39a9c7c989c4cf18a2509fb5ea/codex-rs/core/src/context_manager/history.rs)、[compact.rs](https://github.com/openai/codex/blob/e5c2440d5e9a2c39a9c7c989c4cf18a2509fb5ea/codex-rs/core/src/compact.rs) | 工具结果有独立截断，保留来源与属性，压缩后重新装配基础上下文；不据此声称供应商不透明压缩无损                 |
| OpenCode `3e858dfc11a41d9ac69507b8be347f43f5311dc1` | [compaction.ts](https://github.com/anomalyco/opencode/blob/3e858dfc11a41d9ac69507b8be347f43f5311dc1/packages/core/src/session/compaction.ts)                                                                                                                       | 保留近期原文，支持后台摘要；摘要请求过大时逐级缩短工具输出等内容；仍更新旧检查点，因此没有结构上消除递归摘要 |

默认摘要策略、有效要求原文保护、稀疏提交和预算候选是本方案的设计选择，不能归因于上表项目已经实现或验证。
