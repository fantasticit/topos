# R8d 实施回执

## 事前差异清单（2026-11-27）

逐张核对 `pairs8/light-关于.png`、`pairs8/dark-关于.png` 与用户附图 34、43。事前图稿沿用这两张 Cindy 对照图及 v6 的 `frames/light-030.png`、`dark-030.png`；本轮只对真实更新能力补充状态，不搬参考版本号。

| 区块        | Cindy 值 / 来源                                                    | 当前值 / 来源                                                             | 计划改后                                 |
| ----------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------- | ---------------------------------------- |
| 结构        | 页面说明后 24px 直接放设置卡，AboutSection.tsx:403–405             | 品牌头、再隔一组标题，AboutCenter.tsx:53–66                               | 紧凑品牌版本行归入卡内，删重复组标题     |
| 卡片        | 12px 圆角、内缩分隔线，settings-rows.tsx 的 PAGE_CARD/PAGE_DIVIDER | SettingsGroup，行边界依赖共享组件                                         | 保留共享卡，只在关于页局部收紧结构       |
| 行          | px16、py16、gap12，settings-rows.tsx:164–165                       | SettingsRow 共享组件                                                      | 沿用并对照共享实现，不改其它页           |
| 名称 / 说明 | 13/500/1.5；12/1.4；间距4，settings-rows.tsx:152–156               | 共享行 + hint 的 1.7 行高                                                 | 关于页局部使用 13/12、1.5/1.4            |
| 品牌区      | 参考首卡没有独立大品牌头                                           | 48px 图标、gap16、版本许可按钮右对齐，system-settings.module.css:identity | 卡内紧凑品牌版本，仓库真实链接保留       |
| 更新按钮    | 检查→下载→进度→重启，useUpdateStatus / UpdateNoticeDialog          | 「更新准备」打开离线记录                                                  | 「检查更新」及独立更新弹层，失败可重试   |
| 图标        | lucide-react，常用14/16、描边2；正文间距8                          | 品牌图标48；更新按钮无图标                                                | 不新增替代图标；品牌32，按钮与文字gap8   |
| 空态        | 真实探测版本/检查状态                                              | 恒未连接，check_update 返回 false                                         | 网络、限流、无资产、摘要错误独立失败原因 |
| 亮暗        | Cindy 语义表面 / 次文字 / 分隔线                                   | 现有主题 token                                                            | 只消费 token；无透明/动态装饰            |

## 实施结果

- 已实现的场景：030（关于）、162（在线更新弹层，替代原型模拟准备）；保留 111、161、163、165–167 的既有真实入口。162 的「模拟安装」文案与行为已退役为真实更新操作，没有搬版本样本。
- 品牌区改为卡内 32px 标志 + 12px gap，名称使用设置名称 token（默认 13/500），版本、标语和真实仓库链接保留；不再独占一块大品牌头。空白组头删除，卡片直接接页面。设置行沿用共享组件的 px16/py16/gap12、13/500/1.5 与说明 12/1.4/mt4，按钮使用 small（28px）规格。
- 对照统计已核对 `computed-stats.json.settings-about`：主要名称 `13px/500/19.5px`，说明 `12px/400/16.8px`，卡片半径12，行 padding16，按钮28；`root-vars.json` 的字体与颜色保持由现有主题 owner 提供，未另立色板。品牌区与更新能力是产品自身的真实信息，Cindy 中专属运行组件没有复制为平台固定行，继续通过真实组件版本弹层阅读。
- 更新服务：稳定渠道请求 GitHub `releases/latest`；预发布渠道读取最近100条 Release 并按 semver 选择。草稿与无效版本排除，预发布缺省排除；检查与下载去重，失败保留原因，重新检查使旧候选失效。
- B：下载到原生系统下载目录，文件名保留原资产名并加随机前缀避免覆盖。独占创建 `.part`，按声明大小限制下载、增量 SHA256 校验，成功后重命名；失败清理临时文件，不提供打开入口。网络、403/429、缺少平台包、缺少清单、摘要失败均可重新检查。
- A：原生层持有 Update 与验签后的字节；有公钥和 `latest.json` 时优先走 Tauri updater，核对清单版本与 Release 候选一致。安装前复用 prepare/handoff 生命周期屏障，停止宿主后安装并重启；检查失败不退回无屏障安装。Tauri 此路径是签名整包更新，不声称实现二进制差分。
- 启动10秒后检查，每30分钟复查；托盘「检查更新…」不依赖设置页挂载，可下载并打开目录或确认重启安装。关于页独立弹层显示版本、纯文本说明、下载进度、结果和重试；关闭弹层不取消下载。
- 自动安装偏好与预发布偏好写在原生 app_config_dir/online-update.json。macOS/Windows 用系统最后输入时间，连续10分钟无输入、已下载验签且生命周期无任务/草稿阻断时才安装；B 路径禁用并明确要求手动安装。亮暗色仅消费现有 token；新增样式不使用动画或透明材质。
- 发版：公开公钥通过构建覆盖配置注入；私钥只在 Actions 环境。四平台收取对应签名包并聚合 `latest.json`，普通包始终生成 `SHA256SUMS.txt`。生成配置位于已忽略的 `.build-stamps/updater.conf.json`，不进版本库。品牌仓库地址同源于 distribution/topos-brand.json，构建时随 host dist 分发。

## 新增与修改接口

- 宿主控制面新增 `release-update.read {}`、`release-update.check {includePrerelease?: boolean}`、`release-update.download {}`；返回 phase、候选版本/标签/说明/平台资产、字节进度、校验后路径或可恢复错误。调用者为桌面原生更新模块；下载目录和当前应用版本来自原生进程启动环境，不接收页面自选写入路径。
- 原生命令新增 `desktop_update {action, enabled?}`，action 为 read/check/download/channel/automatic/install；既有 `check_update` 保持 boolean 返回契约，改为真实检查，失败返回错误。invoke 白名单同步接线。
- `lifecycle::install_update` 复用既有退出屏障；普通安全重启与退出继续走原路径。
- 桌面测试新增 `@/` 根目录别名，仅为构建脚本测试使用，不改变运行时导入。

## 验证证据

- `pnpm --filter @topos/host exec vitest run test/updates/releases.test.ts test/updates/service.test.ts test/about/components.test.ts`：14/14，通过；网络全部为注入 fetch 夹具，没有请求真实 GitHub。
- `pnpm --filter @topos/app exec vitest run test/features/diagnostics/application/use-online-update.test.tsx test/features/diagnostics/ui/online-update-dialog.test.tsx test/features/diagnostics/ui/settings-wire.test.tsx test/features/diagnostics/ui/brand-repository-link.test.tsx`：7/7，通过；覆盖检查/下载/安装调用、迟到只读回执、失败重试、真实设置注册入口与仓库操作。
- `pnpm --filter topos-desktop exec vitest run test/updater-release.test.ts test/shell.test.ts`：8/8，通过；含子进程实际生成清单和摘要、无私钥退回、有私钥无公钥阻断、平台签名键映射及 invoke 接线。
- `pnpm --filter @topos/host typecheck`、`pnpm --filter @topos/app typecheck`、`pnpm --filter topos-desktop typecheck`：均通过。初次 host 检查失败的根因为旧 dist 缺少声明；仅构建 core、plugin-contract、plugin-node-api、plugin-runtime 四个直接相关依赖后恢复，未改它们的源码。
- 三包 `lint`：均通过。`pnpm --filter @topos/host build`：通过，包含品牌资源分发步骤。Prettier 与 `git diff --check`：通过。
- 变异：暂时删除下载校验中的 SHA256 比对，`service.test.ts` 1条变红（错误内容错误进入 ready）；随后逐字节恢复。还原 SHA256：`585f822b5e4b45dbf64e2a6c1a991a4de8f93c55d5ca76c6ec140ee8d2b44f22`。恢复后14条宿主用例通过。
- 新原生模块已用 rustfmt 解析与格式化；按切片约定未运行 cargo，也未启动端口或做真机截图。没有提交、推送、依赖或 lockfile 改动。
- `sumi run check`：delta 档 PASS，首次回执 `check#r20261127154552051-0d194e`，复核回执 `check#r20261127155134914-3bf515`；仅列既有 control 信息，无阻断 next。最终回执 `check#r20261127155430916-08803a` 为 PASS（包含最后的未知总大小字节进度与更新说明键盘焦点修正）。

## 未对齐项、限制与指挥验收

- **尚未验收**：Rust 编译、真实 v0.0.9 的联网下载与摘要、签名产物构建及重启安装、菜单原生对话框、亮暗/窄窗/减少动态效果与减少透明的真机结果。不能将 Vitest 或格式化通过当成安装成功。
- **Linux 自动安装未启用**：当前没有可靠且不新增依赖的系统空闲读取端口；显示原因并保留手动签名安装，不能假称支持10分钟系统空闲检测。macOS/Windows 的原生空闲端口仍需分别编译、真机验证。
- 构建公钥与仓库私钥尚需用户按 tasks.md 配置；旧安装没有公钥时走 B。真实 Release 内容来自用户已核对事实，本次没有访问网络验证该版本。
- 原生更新服务需要本次版本的桌面宿主进程；若仍连接到旧版或命令行启动的宿主（缺少桌面版本/系统下载目录环境），应先结束旧宿主并重新启动桌面应用。未添加静默重启既有宿主的行为。
- 与 design-language.md 冲突处：以 Cindy 设置行13/12字号、16px padding、28px辅助按钮为准；品牌大头改为卡内紧凑品牌行。没有复制 Cindy 云数据或专属组件；品牌区仍保留 Topos 自身真实版本与仓库信息。视觉残差由指挥截图反馈后处理。
- 需要指挥裁决：无新增产品裁决；需配置签名密钥并完成上述原生验收。Linux 系统空闲适配可作为后续切片。
