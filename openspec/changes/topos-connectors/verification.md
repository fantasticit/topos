# 本次交付验证

日期：2026-09-05。范围包含规格、HTML 交互设计稿、正式桌面界面、共享连接器运行时、微信与企业微信提供方，以及内核插件热插拔接线。未使用真实平台账号做端到端验收。

## 执行结果

| 检查                                   | 结果                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `@topos/core` lint / typecheck / build | 通过；261 个测试文件、2987 条用例通过，15 条跳过                                           |
| `@topos/plugin-connectors` 全套检查    | 通过；6 个测试文件、23 条用例通过                                                          |
| 微信／企业微信提供方全套检查           | 通过；分别 3 条、4 条用例通过                                                              |
| `@topos/host` lint / typecheck / build | 通过；197 个测试文件、1291 条用例通过                                                      |
| `@topos/app` lint / typecheck / build  | 通过；341 个测试文件、2609 条用例通过                                                      |
| `@topos/cli` lint / typecheck / build  | 通过；105 个测试文件、1137 条用例通过                                                      |
| `@topos/plugin-automation` 全套检查    | 通过；19 个测试文件、362 条用例通过                                                        |
| 补丁格式                               | `git diff --check` 通过                                                                    |
| Chrome 浏览器交互检查                  | 21 项通过，0 脚本异常，0 外部服务请求                                                      |
| 正式 app 冒烟                          | 目录、彩色图标、schema 表单与连接器能力即时停用／恢复均通过                                |
| 富媒体发件箱变异                       | 将附件从末分片改挂首分片，`engine.test.ts` 1 条失败；恢复后 11 条通过，恢复前后 SHA-1 一致 |
| 原会话回复与已有文件发送变异           | 强制重新确认时 2 条失败；清空附件队列时 1 条失败；恢复后 3 条通过                          |
| 主题与尺寸                             | 1440×1050 亮／暗桌面、390×844 窄屏、720×525 缩放等效视口已捕获                             |
| 机械设计检测                           | detector 输出 `[]`                                                                         |
| 独立设计复核                           | ship；原三个交互问题、两项截图证据问题均 resolved                                          |

浏览器检查覆盖目录过滤、示例隐藏、空态、Escape 焦点恢复、扫码过期、授权配置校验、首次无消息、暂停、模拟收发、回复恢复、凭据退出不残留 DOM、允许成员必填、不确定发送确认、删除、暗色 token、窄屏溢出、弹窗与底部操作栏边界、自定义 MCP 跳转示意。

运行时用例覆盖：入站先持久化与去重、群和成员隔离、远程提问恢复、长任务心跳、发送不确定性、暂停边界、插件批准与撤销、提供方替换、能力块即时启停，以及孤立工具调用恢复。将“只接纳清单已声明的 provider”判据反转后，插件热插拔用例失败 1 项；逐字节恢复后回归通过。新增认证 schema 边界用例先失败 2 项，实现校验后 3 项全部通过；随后故意把图标约束放宽为任意字符串，目标用例失败 1 项，恢复后 3 项重新通过。

针对连接器来源会话，新增用例验证回复原绑定不经过桌面确认、跨绑定发送仍需确认，以及工作区图片按原字节进入 BlobStore 和媒体发件箱。故意把同源判断改成始终确认时 2 条用例失败；故意丢弃发送队列附件时 1 条用例失败；两处恢复后定向用例与宿主全套用例通过。

原型阶段的三次变异分别验证：配置修改不能改写历史投递事实；恢复回复条件不能绕过暂停发送；认证失败不能覆盖用户输入的机器人 ID。

## 证据文件

- [浏览器检查结果](../../../.impeccable/review/connectors/checks.json)
- [变异结果与还原校验摘要](../../../.impeccable/review/connectors/mutations.json)
- [亮色目录](../../../.impeccable/review/connectors/desktop-catalog.png)
- [服务详情](../../../.impeccable/review/connectors/desktop-detail.png)
- [微信授权](../../../.impeccable/review/connectors/desktop-authorization.png)
- [企业微信凭据接入](../../../.impeccable/review/connectors/desktop-wecom.png)
- [回复恢复](../../../.impeccable/review/connectors/desktop-recovery.png)
- [暗色目录](../../../.impeccable/review/connectors/desktop-dark.png)
- [暗色恢复](../../../.impeccable/review/connectors/desktop-dark-recovery.png)
- [窄屏暗色](../../../.impeccable/review/connectors/narrow-dark.png)
- [窄屏授权](../../../.impeccable/review/connectors/narrow-authorization.png)
- [缩放等效视口](../../../.impeccable/review/connectors/zoom-equivalent-detail.png)

截图取稳定主题状态，关闭过渡动画后捕获；截图是运行结果，不是生成图片。原型直接引用仓库原品牌资源与主题，无新制作的品牌栅格素材。

## 结论边界

- 上表覆盖本次修改涉及的八个包，不代表未修改包的全仓重新验证。
- 缩放等效视口验证的是可用面积收缩；不声称已实测系统辅助功能文字放大或真实浏览器 200% 缩放。
- 连接器提供方已经可以由已授信内核插件动态贡献、撤销与恢复；ESM 顶层代码仍需重启进程才能从内存彻底卸载，这与现有内核插件边界一致。
- 本地实现不替代真实平台认证、消息窗口、配额、掉线重放和独立接入条件的账号验收；这些项目仍在 tasks.md 中保留。
