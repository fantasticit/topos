# 实现与验证记录（2026-09-07）

## 实现位置

- 助理持久配置、迁移、权限与控制面：`packages/topos-host/src/assistants/`；本地提交统一经过 `input-idempotency.ts`。
- 飞书机器人：`packages/topos-host/src/connectors/feishu-{adapter,message,queue,transport}.ts`，从原通道管理器装配。
- 飞书业务凭据预检：`feishu-preflight.ts`；Canva 与飞书业务进程：`managed-tools.ts`。
- 跨对话客户端生命周期：`managed-session.ts`；配置与凭据清理串行操作：`managed-control.ts`。
- 桌面运行接线：`managed-mcp-runtime.ts`、`mcp-setup-driver.ts`、`mcp-rpc.ts`。
- 产品页面：`AssistantCenter.tsx`、`ExternalConnectorCenter.tsx`，通过 `WorkspaceRoutes.tsx`、`AppPanes.tsx` 和导航入口挂载。

## 已执行验证

- 宿主全量：`pnpm --filter @topos/host test`，229 个文件、1,414 项通过。
- 消息通道全量：`pnpm --filter @topos/plugin-connectors test`，7 个文件、32 项通过。
- 界面全量回归首次 2,766 通过、5 失败：新增助理路由标题遗漏、公开模块边界遗漏及旧 MCP/导航断言。已补标题与公开导出，声明单向 connectors → mcp 依赖，更新入口验收；对应 4 文件 31 项复跑通过。
- 界面 TypeScript 检查与生产构建通过（构建仍有既有大 chunk 提示）。
- 测试门禁映射回归：111 项通过。
- 宿主 TypeScript 生产编译：`pnpm --filter @topos/host build` 通过。
- 受管生命周期包含删除后的旧快照、批量导入替换、原本停用配置上的登录取消；独立 reviewer 另用工作区解析屏障验证停用期间的迟到 test/activate 均拒绝启动。
- 飞书官方 MCP 真实本地 stdio 协议检查：完成 initialize 与 listTools，发现 17 个工具。使用测试配置，仅验证随包入口及协议，没有调用飞书外部业务；工具发现是静态的，因此正常产品链路先进行应用 token 凭据预检。
- `impeccable detect` 对新页面检查结果为空。

- 最终审查补充：分片之间暂停（先红 1 项，修正后恢复仅发送余片）；删除助理后的迟到通道引用（先红 1 项，修正后不持久化孤立引用）。助理及通道宿主回归 17 文件 60 项通过。

- 飞书 SDK 传输层补充 10 项行为测试：身份验证、持久化回执传播、初始化超时、中止、启动失败、就绪后故障及发送结果分类。

## 最终推送门禁补充

- 干净提交上宿主覆盖率回归：230 文件、1,425 项通过，行覆盖率 93.06%（门槛 93%）。界面覆盖率回归：375 文件、2,771 项通过，行覆盖率 91.67%。
- 桌面运行时依赖装配发现两种实际故障：`buffer` 与内置模块重名时解析成非路径标识；`strict-url-sanitise` 仅提供 import 导出且隐藏清单，无法用 require 条件定位。保留普通入口与清单解析，最终沿消费者的 Node 查找路径定位已安装清单并 realpath，未执行依赖入口。
- 两种故障分别先红后绿，4 项真实临时包树测试通过；覆盖重名、子路径导出、隐藏清单与 import-only。独立审查通过。
- 运行时装配恢复成功，`file -b` 校验本机 sidecar 为 `Mach-O 64-bit executable arm64`；这不代表完整安装制品或 Windows 验收。

- 桌面完整 `pnpm --filter topos-desktop test` 退出码 0：13 个 Vitest 文件、110 项通过，后续 Cargo 测试通过。

## 变异检验

每项独立改坏后运行对应用例，均出现 1 项失败；随后逐字节还原，再运行正确实现：

| 变异                             | 被杀死的用例                               |
| -------------------------------- | ------------------------------------------ |
| 把网络结果不确定误分类为明确失败 | `test/connectors/feishu-transport.test.ts` |
| 删除旧助理本地会话的归档保护     | `test/assistants/rpc.test.ts`              |
| 空队列轮询每次都写盘             | `test/connectors/feishu-queue.test.ts`     |
| 移除飞书监听的中止回调           | `test/connectors/feishu-adapter.test.ts`   |
| 暂停助理后继续实际投递           | `topos-connectors/test/suspended.test.ts`  |

## UX 对照：存量补录

此记录和截图在实现之后归档，不能当作实现前初稿。设计版本为本 change 的三对象职责分离。

![外部连接器暗色界面](ux/connectors-dark.png)

使用仓库内 `test/assistant-connectors.html` 夹具进行 Chromium 界面检查：1280×720 亮色助理设置、暗色外部连接器；760×680 暗色飞书配置对话框。字段与操作可见，无横向裁切，Escape 关闭后焦点返回触发按钮。夹具使用静态数据，不发送外部请求。实际控制面行为由宿主与界面集成用例验证。

## 未验证与未交付边界

- 没有完成真实 Canva 账号授权、设计读写或客户回调白名单批准；官方文档与 OAuth 元数据只证明协议要求。
- 没有真实飞书租户的文档读写、多维表格操作或机器人消息往返验收。应用身份不等于用户身份，不推定客户已授予相关权限。
- 未执行此版 macOS/Windows 安装制品验收。飞书 MCP 的传递依赖含 keytar；当前应用身份模式本机无需加载其原生扩展，不能由此推定 Windows 制品可用。
- 持久空闲截断、手动重置对话、企业微信业务连接器及其余品牌专用预设尚未实现，保留在 tasks.md，不能标为完成。
- Canva 删除只清理本地 OAuth 缓存，不声称已经撤销服务端授权。

## 扫码绑定验收续作

- 官方服务实际 init/begin 请求成功，二维码主机为 open.feishu.cn，轮询间隔 5 秒。没有完成用户扫码，没有创建机器人或发送消息。
- 飞书扫码协议与适配器、管理器接线：3 文件 14 项通过；含扫码者 Open ID、秘密隔离、取消与迟到结果、过期、限速、拒绝、未知或不支持身份、有效期字段兼容。
- 助理及通道界面：2 文件 9 项通过。补回高级投递管理与重试入口；群白名单独立展示，重绑保留已有群配置。
- 变异：将绑定成员从扫码者 Open ID 改为应用 ID，真实管理器接线用例失败 1 项；逐字节还原后相关 14 项通过。
- Chromium 检查 1280×850 亮色通道卡片、680×760 暗色二维码，窄屏无横向溢出；二维码固定黑码白底。使用静态夹具，不替代实际扫码验收。
- 独立 review 发现的投递恢复入口和群白名单回归均已修正并复核。

## 本地助理直达入口与设置改版

默认本地助理 RPC 回归含重复／并发准备（5 项宿主助理测试通过），UI 与主题检查 12 项通过。前端类型检查、宿主编译及变更文件 lint 通过。实际 dev 浏览器从侧栏进入本地对话、打开设置并验证 1280 宽与 680 宽布局无横向溢出。上下文空闲重置仍未实现，界面明确说明现状。
