# 插件界面保留与会话续期

本规格替代 `topos-plugin-route-cache` spec「缓存失效」中「临近会话有效期时重新加载」、
`topos-windows-material-plugin-return` spec 场景 S3 中的数量与时间上限，以及
`topos-unified-plugin-boundary` `specs/plugin-application-surface/spec.md` 中「短期 session」的字面含义
（用户裁决 2026-10-29，理由见本 change design.md「推翻的既有裁决」）。

## 宿主

### Requirement: 同一会话滑动续期

宿主 SHALL 提供 `plugin.surface.renew { sessionToken } → { expiresAt }`，只在 control 通道上可调用。
续期 SHALL 延长同一 token 的到期时间，路径、token、nonce 均不变。

#### Scenario: 续期过的界面越过原有效期仍能取资源

- **GIVEN** App 打开一个界面，取得 token 与到期时间 T
- **WHEN** App 在 T 之前续期，时间随后越过 T
- **THEN** 该 token 下的文档与子资源 SHALL 仍以 200 交付
- **AND** 同一 token 的 control 调用 SHALL 仍被接受

#### Scenario: 未续期的界面到期失效

- **GIVEN** App 打开一个界面后从未续期
- **WHEN** 时间越过到期时间
- **THEN** 该 token 下的资源 SHALL 返回 404

#### Scenario: 续期被拒时给出可区分的原因并吊销

- **WHEN** token 未知、已过期、插件或界面已不可用、目录摘要与签发时不同，或嵌入界面的活动贡献换代
- **THEN** 宿主 SHALL 以 `PLUGIN_SURFACE_RENEWAL_REJECTED` 拒绝，`reason` 分别为
  `unknown` / `expired` / `unavailable` / `digest-changed` / `contribution-changed`
- **AND** 被拒的 token SHALL 立即失效，其资源返回 404

#### Scenario: 管理界面不受停用影响

- **GIVEN** 一个 `lifecycle: 'management'` 的界面
- **WHEN** 其插件被停用后 App 续期
- **THEN** 续期 SHALL 成功（与签发同一判据）

### Requirement: 吊销

宿主 SHALL 提供 `plugin.surface.close { sessionToken } → { closed }`，只在 control 通道上可调用，幂等。

#### Scenario: 吊销后立即不可用

- **WHEN** App 吊销一个仍有效的 token
- **THEN** 该 token 下的资源 SHALL 立即返回 404，control 调用 SHALL 被拒绝
- **AND** 再次吊销 SHALL 返回 `closed: false` 而不报错

## App（界面侧，下一棒实现；UX 初稿见本 change design.md「界面可见变化」）

屏幕 S1–S4，v1，2026-10-29，状态：用户已确认（2026-10-29）；图内页脚的「初稿（待确认）」是出图时的字样，以本行为准。设计源：[ux-draft-v1.html](../../assets/ux-draft-v1.html)。

![S1、S2 亮色](../../assets/ux-draft-v1-a-light.png)

![S1、S2 暗色](../../assets/ux-draft-v1-a-dark.png)

![S3、S4 亮色](../../assets/ux-draft-v1-b-light.png)

![S3、S4 暗色](../../assets/ux-draft-v1-b-dark.png)

### Requirement: 页面型与常驻型界面保留

A 页面型（route；settings 的 pane / plugin / diagnostics；工作栏弹窗；检视分区）与 B 常驻型
（输入框扩展 inline / popover；app-feedback）界面 SHALL 在离开后保留原 DOM、会话与界面内状态，
重开时直接显示，不再签发会话、不显示加载占位。保留 SHALL NOT 按数量或时间淘汰。
C 实例型（转录卡、输入请求、`openPanel` 抽屉）维持现状。

#### Scenario: 重开直接显示原状态

- **GIVEN** 用户打开过一个页面型插件界面并已就绪，在其中滚动或输入
- **WHEN** 用户离开并在任意时长之后返回（期间未发生失效条件）
- **THEN** 界面 SHALL 显示离开前的状态，`plugin.surface.open` 调用次数 SHALL 不增加

#### Scenario: 隐藏期间续期

- **GIVEN** 一个保留中的隐藏界面
- **WHEN** 其会话临近到期
- **THEN** App SHALL 续期同一 token，而不是重新签发

#### Scenario: 失效条件作废

- **WHEN** 插件停用、包摘要变化、续期被拒、宿主重启，或界面处于失败态
- **THEN** 对应条目 SHALL 作废并吊销；下次进入重新加载
- **AND** 工作区或会话变化 SHALL 只让旧条目不被命中，不作废它

#### Scenario: 工作区或会话被删除时释放

- **GIVEN** 某个工作区或会话下保留着隐藏的插件界面（主窗口插件页、设置栏目、配置二级页、工作栏弹窗、检视分区）
- **WHEN** 该工作区被删除，或该会话被删除、归档而从会话清单里消失
- **THEN** 这些隐藏条目 SHALL 立即卸载并吊销会话
- **AND** 存在性 SHALL 只取平台已有的工作区列表与会话清单，不点名任何插件；没连上后台服务、开场未完成时，「清单里没有」SHALL NOT 被当成「已删除」；会话清单还没列过的工作区里的会话条目 SHALL NOT 因此释放
- **AND** 此刻正显示着的条目 SHALL NOT 因此卸载（它由平台自己把当前会话、当前工作区移开）

#### Scenario: 检视分区按会话保留

- **GIVEN** 用户在会话甲、乙的检视分区都打开过插件分区
- **WHEN** 用户从乙切回甲，或关闭右栏后重开
- **THEN** 甲的分区 SHALL 直接显示原状态，不重新加载

### Requirement: 断连冻结

后台服务连接中断期间，已显示的插件界面 SHALL 保留在原位、不可交互，并以文字（不只靠颜色）说明
内容可能不是最新；重连后续期成功 SHALL 直接恢复交互，不重新加载。

#### Scenario: 断连越过有效期后重连

- **WHEN** 一块插件界面（含检视分区）断连期间越过了会话有效期，随后连接恢复
- **THEN** 断连期间 SHALL 不经已断开的连接续期或重开
- **AND** 重连后经新连接续期；宿主拒绝（含已过期）即作废并重新打开，界面恢复，不停在失败态，用户无需手动重新加载

#### Scenario: 说明位置按布局区分（S3b，v2）

屏幕 S3b，v2，2026-10-29，状态：用户已确认（2026-10-30）。设计源：[ux-draft-v2.html](../../assets/ux-draft-v2.html)。

![S3b 亮色](../../assets/ux-draft-v2-s3b-light.png)

![S3b 暗色](../../assets/ux-draft-v2-s3b-dark.png)

- **WHEN** 连接中断时，页面型布局（`page`、`workspace`、`panel`）与检视分区里有已显示的插件界面
- **THEN** 内容顶部显示 S3 同一句说明（检视分区整组一条，文案与 S3 相同）
- **WHEN** 连接中断时，非页面型布局（`inline`、`popover`：输入框扩展、工具条浮层、转录卡片、全局反馈）里有已显示的插件界面
- **THEN** 它只冻结（不可交互、不可聚焦、尺寸不变；浮层若开着则保持打开但不可交互），不各自插入说明；断连状态由工作栏的「未连接」标记统一表达
- **AND** 工作栏「未连接」标记 SHALL 是读屏状态区域（`role="status"`），断开时被播报
- **AND** 检视分区说明条与工作栏「未连接」同时出现不算重复，两处都保留
- **AND** 页面型与否 SHALL 只按目录里该界面的 `layout` 声明判定，不按槽位、不按插件（说明条是否显示另受下一场景的补充规则修订）

#### Scenario: 非页面型界面挂在遮挡工作栏的弹窗里（S3b 补充规则，v3）

屏幕 S3b 补充，v3，2026-10-30，状态：用户已确认（2026-10-30）。设计源：[ux-draft-v3.html](../../assets/ux-draft-v3.html)。本场景修订上一场景的「页面型与否只按 `layout` 判定」：说明条判据为 `layout` 是页面型，或挂载点处在遮挡工作栏的弹窗里。

![S3b 补充 v3 亮色](../../assets/ux-draft-v3-s3b-light.png)

![S3b 补充 v3 暗色](../../assets/ux-draft-v3-s3b-dark.png)

- **WHEN** 连接中断时，设置弹窗（插件栏目、诊断块）或工作栏弹窗里有已显示的非页面型（`inline` / `popover`）插件界面
- **THEN** 它冻结，并在内容顶部显示与页面型相同的那一条说明（工作栏被遮罩盖住，「未连接」看不见）
- **AND** 判据 SHALL 只看 `layout` 与挂载点陈述的容器事实（处在遮挡工作栏的弹窗里），不按槽位、不按插件
- **AND** 同一界面挂在工作栏可见处（如输入框扩展）时仍不出说明条

### Requirement: 加载占位延迟

所有槽位首次加载时 SHALL 在约 150 ms 内不显示加载占位；超过阈值才显示。
