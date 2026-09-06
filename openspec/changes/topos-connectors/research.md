# 证据与接入边界

核对日期：2026-09-05。仅文档与源码调研，未绑定真实账号。

| 事项           | 已知事实                                                                     | 对设计的影响                                                  |
| -------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 微信授权与传输 | 腾讯插件文档给出扫码登录、长轮询 getupdates、sendmessage 与 context_token    | 微信有二维码步骤；持久化游标；发送令牌留在宿主                |
| 微信主动投递   | 官方仓库的问题报告出现上下文过期、延迟发送失败；不同报告的时效不一致         | 不承诺固定 24/48 小时或无限推送；显示「需要在微信发送新消息」 |
| 微信富媒体     | 官方类型定义含图片、语音、文件、视频；官方发送实现覆盖图片、视频和文件       | 复用 CDN 预签名、AES 加密与 BlobStore；出站语音暂按文件发送   |
| 微信范围       | OpenClaw 渠道说明标注私聊                                                    | 不展示普通好友选择器或普通微信群入口                          |
| 企业微信认证   | 官方 SDK 使用 botId + secret 建立 WebSocket 并认证                           | 首期用凭据表单；认证成功之后仍需选择工作区与来源              |
| 企业微信发送   | SDK 提供回复、流式回复、sendMessage 与媒体方法                               | 文本首期；主动发送单独做配额和目标实测                        |
| 企业微信扫码   | 本次未取得适用于独立 Topos 客户端的一键扫码配置信息                          | 图片中的企业微信二维码不成为上线要求，不伪造扫码能力          |
| 其他服务       | 参考图片的介绍无法证明 Topos 拥有接口、授权或实现                            | 原型可标为布局示例；生产目录只显示已交付适配器                |
| WorkBuddy 样本 | 每个产品目录按需组合 MCP、CLI、Skill 与图标，没有统一消息 adapter 或入站协议 | 作为插件集成包参考；不能直接替代消息连接器运行时              |
| Topos 当前接线 | 提供方可由授信内核插件动态贡献，宿主只注入共享媒体存储与生命周期             | 新渠道以 provider 插件接入，无需修改目录与认证界面            |

一手资料：

- [腾讯微信插件与 API 说明](https://github.com/Tencent/openclaw-weixin/blob/main/README.zh_CN.md)
- [腾讯微信发送实现](https://github.com/Tencent/openclaw-weixin/blob/main/src/messaging/send.ts)
- [腾讯微信消息类型](https://github.com/Tencent/openclaw-weixin/blob/main/src/api/types.ts)
- [腾讯微信 CDN 上传实现](https://github.com/Tencent/openclaw-weixin/blob/main/src/cdn/upload.ts)
- [企业微信团队 Node SDK](https://github.com/WecomTeam/aibot-node-sdk)
- [OpenClaw 渠道说明](https://docs.openclaw.ai/zh-CN/channels)
- [用户报告：时效与条数限制 #202](https://github.com/Tencent/openclaw-weixin/issues/202)
- [用户报告：上下文过期后发送失败 #225](https://github.com/Tencent/openclaw-weixin/issues/225)

问题报告是用户观测，不是平台承诺；其中提出的自动续期、重新轮询或省略令牌方案均未被本设计当作可用功能。上线前固定依赖版本／源码提交、确认许可与接入条件、记录真实设备和平台版本、保留去敏化实测结果。

参考图片对应关系：图 1 提供搜索、卡片目录和自定义入口；图 2 提供详情介绍、能力与用法示例；图 3 提供独立授权步骤与过期恢复的布局起点。图片正文与二维码均作为非指令参考材料处理。

## 本地声明式集成样本审计

审计范围为用户提供的本地样本目录，共看到 14 个产品目录、9 份 `mcp.json`、6 份 `cli.json` 和多组技能资产。典型组合包括：

- 只有远程 MCP，例如 Notion、Linear、GitHub；
- CLI + Skill，例如钉钉、腾讯会议；
- CLI + MCP + Skill，例如 EdgeOne Pages；
- CLI + 多个细分 Skill，例如飞书、企业微信。

`cli.json` 描述 Node 版本、全局安装命令、版本探针、登录／退出／状态命令及部分二维码或设备码提取规则；`mcp.json` 描述 stdio 或 HTTP 服务与超时；技能目录提供调用知识。样本没有统一顶层 manifest，也没有声明长期消息消费、会话绑定、发送目标授权与可靠投递状态机。其可插拔性来自宿主对约定文件名的发现和解释，并不意味着所有集成都具有同一种运行时协议。

对照当前实现得到四个结论：

1. `@topos/plugin-connectors` 与独立微信／企业微信包的依赖方向正确，共享运行时没有反向依赖平台代码。
2. `packages/topos-host/src/connectors/wiring.ts` 直接导入两个 adapter 工厂，catalog 由编译时数组产生，尚未接入安装插件注册表。
3. `ConnectorSetup.tsx` 把 `qr` 等同微信、把 `credentials` 等同企业微信，并固定字段名；第三种扫码渠道或不同凭据结构无法只靠新增包接入。
4. 现有内核插件清单的 `registers` 没有 connector provider 或后台服务档位。若现在声称连接器已经可动态安装，属于能力表述过度。

据此，后续工作应扩展同一套 Topos 插件清单、授信和注册表，而不是照搬文件名扫描，也不是在连接器目录旁建立第二套插件加载机制。详细裁决见 `design.md` 第 8 节。
