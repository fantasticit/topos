# 验证记录（2026-09-07）

## 自动检查

- 宿主连接器、MCP RPC、能力开关回归：33 个文件、135 条通过。
- 界面连接器、飞书回归、MCP 控制面：13 个文件、68 条通过。
- 宿主与界面 TypeScript 检查通过；改动相关 ESLint 通过。
- 桌面 sidecar 真实铺包：17 条通过，21 条不在本次筛选范围。新增用例先在未复制资产时因缺失 build.json 失败；补上 assets 分发后通过。涵盖独立 Node 读取发布组件和后台服务启动/关闭。
- 腾讯会议组件实际解包、哈希、版本探测及损坏恢复通过；五个平台制品已核对格式与哈希。独立评审从固定源码重新构建 macOS arm64，得到相同哈希。

## 红绿与变异检验

- Notion 受管配置、腾讯会议参数与生命周期用例先红后绿。
- 官方未修改的请求实现遇到 HTTP 504 时，POST/PUT/DELETE 分别发送 4 次；负向测试三个子用例失败。应用禁写重试补丁后分别只发送 1 次，用例通过。
- 将 client.ts 的账号变化判断由 !== 改为 ===，对应测试失败：子进程被调用 4 次，超过应有的 3 次。实现按原字节还原，SHA-256 为 86a228d1211902ea37e46de0f25b47557785f9820119a45293853dbb700f935e；还原后相关回归通过。

## 实际界面与宿主接线

使用专用临时 TOPOS_HOME 与真实后台服务，浏览器加载真实 ExternalConnectorCenter 和 createMcpPort。保存 Notion 后通过独立 RPC 读取到 managed-notion、topos-managed:notion、enabled=false，随后移除测试配置。未执行真实 OAuth，不将默认停用当作可用。

对照事前 v1 初稿：保留既有卡片、主题与管理入口；Notion 入口明确为配置连接，保存后继续已有检测流程。腾讯会议安装步骤在 v2 裁决后改为随包组件准备。亮暗目录与窄窗口已逐图查看，窄窗口无水平溢出；两个授权说明弹窗内容和按钮完整。

- [亮色实现](assets/implementation-light.png)
- [暗色实现](assets/implementation-dark.png)
- [窄窗口实现](assets/implementation-narrow.png)
- [Notion 弹窗](assets/implementation-notion.png)
- [腾讯会议授权模拟](assets/implementation-meeting-preview.png)

腾讯会议授权页截图使用模拟状态，只验证布局，不代表授权成功。真实账号 OAuth、会议业务读写、完整 Windows 安装包上机验收尚未进行。Windows 官方共享注册表凭据边界见 design。

## 收尾复跑说明

最后单独运行安装用例时，原生组件的 --version 探测曾触发一次 10 秒超时；相同代码再次运行，2 条用例在 955ms 内通过。此前完整相关回归亦通过。未取得该次超时的根因证据，因此不宣称消除偶发超时，保留为实际安装观察项。

首次推送门禁发现宿主包清单仍只接受 dist/bin/prompts，未允许新增随包组件：1483 条通过、1 条失败。已将精确发布白名单加入 assets/tencent-meeting；不放宽为任意 assets。真实铺包用例另行验证实际可读取组件。
