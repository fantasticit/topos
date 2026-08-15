## 1. 包骨架与依赖审计

- [x] 1.1 创建 `packages/topos-host`（package.json、tsconfig、vitest、eslint，`files` 只含 dist）
- [x] 1.2 创建 `packages/topos-app`（Vite + React，测试在 `test/`，import 走 `@/`）
- [x] 1.3 创建 `packages/topos-desktop`（Tauri 2 壳占位，尚不打包 sidecar）
- [x] 1.4 Red：host / app 的依赖审计——禁止 Electron、`@ant-design/x`、`x-sdk`、agent 编排框架、应用框架；host 禁止 import `@topos/cli`；app 禁止 import `@topos/cli` 与 `@topos/core` 的 Node 入口（只许 `protocol`）
- [x] 1.5 Green：审计测试落地；host 只依赖 `@topos/core`

## 2. 回环、凭证与控制面骨架

- [x] 2.1 Red：宿主启动后控制面与 agent 通道未绑定非回环地址
- [x] 2.2 Red：无凭证的连接或首个写请求被拒绝
- [x] 2.3 Green：loopback + 一次性 token（内存，不落盘）
- [x] 2.4 Red：`workspace.list/create/select` 不产生 agent 协议帧、不改进行中 run 的 `seq`
- [x] 2.5 Green：控制面 JSON-RPC 经组合根读写工作区（`DocStore`），界面路径禁止直写盘（机检：app 源码无 `node:fs` / Tauri fs 写 `AGENT_HOME`）

## 3. 会话锁与多会话 agent 信封

- [x] 3.1 Red：同一 `sessionId` 第二写者失败，且锁记录可被另一进程读到占有者
- [x] 3.2 Green：会话锁写入进程级文档；不同会话互不阻塞
- [x] 3.3 Red：两会话并行提交，事件不混入对方会话日志；同一会话第二句不叠跑
- [x] 3.4 Red：`detach` 后 run 仍继续；`archive` 先中止再放锁
- [x] 3.5 Green：会话表 + 信封（attach/detach/frame/status）；内层帧走 `@topos/core/protocol` 编解码
- [x] 3.6 Red：`resume{fromSeq}` 只补差量，重复 seq 不产出第二次呈现事件（host 侧准入可测）

## 4. 模型档案

- [x] 4.1 Red：`model.list` 不含密钥原文，能区分已配 / 未配
- [x] 4.2 Red：无当前档案或无密钥时开始 run 失败，且未发起模型调用
- [x] 4.3 Green：用户级 `ModelDoc` 经 `DocStore`；`upsert/select` 后下一场 run 用新档案
- [x] 4.4 控制面留 `maxConcurrentRuns` 整型，缺省 4

## 5. 技能 / 专家 / 工作流 / 资料库 / 插件

- [x] 5.1 Red：切换工作区后技能列表不含上一工作区的资产
- [x] 5.2 Green：`skill/expert/workflow` 的 list/read/write 走约定目录
- [x] 5.3 Red：`library.explain` 对已清理 vs 从未存在给出两种结局；retrieve 契约无 http(s) URL 字段
- [x] 5.4 Green：资料库投影对接 `@topos/core` 资料库
- [x] 5.5 Red：清单损坏的插件不得当作无限制加载；停用后激活事件不再拉起
- [x] 5.6 Green：`plugin.list/audit/enable/disable`；无商店 API

## 6. 写锁与并发预算

- [x] 6.1 Red：两会话同时 Write/Edit 同一 realpath，后者得「文件正忙」类结果，run 不终止、不计失败预算
- [x] 6.2 Red：写锁不挡住另一会话的 Read
- [x] 6.3 Green：进程内按 realpath 的跨会话写锁
- [x] 6.4 Red：run 数打满时新会话进入 `queued`，不丢输入
- [x] 6.5 Red：子进程打满时工具返回可恢复结果，run 不被标成「从未执行」终止
- [x] 6.6 Green：预算闸门；`queued` / `quota` 映射按 design D4

## 7. 桌面壳与信息架构

- [x] 7.1 Red：打开设置后关闭，当前会话标识仍在（不卸载）
- [x] 7.2 Green：侧栏（新建 / 助理 / 连接器 / 工作流 / 任务列表 / Spaces）+ 主列路由；设置覆盖层
- [x] 7.3 Red：启动台在未发第一句时不是空对话线程；入口只来自当前工作区专家与技能
- [x] 7.4 Green：启动台；禁止一级导航出现 Craft/Plan/Ask 与垂直分类药丸（机检：导航表是闭集）
- [x] 7.5 集中语义 token；缺省亮色可切暗色；测行为不测色值字符串，测切主题后对比角色仍存在

## 8. 转录

- [x] 8.1 Red：两工具交错进度按 `callId` 分组，不按到达顺序拼成一段
- [x] 8.2 Red：未知事件类型降级通用行且后续已知事件继续
- [x] 8.3 Green：协议 → GUI 视图模型（seq 准入、冻结 `message.end`）；不依赖 CLI `view/`
- [x] 8.4 Red：工具正文默认只有预览+定位，展开才向 host 取回（状态体积不随全文涨）
- [x] 8.5 虚拟列表只挂载可见行；增量按帧合并（测「完成段冻结后不再因后续 delta 变」）

## 9. 输入条、斜杠命令与审批

- [x] 9.1 Red：输入条权限档为 `read-only` 时，写入类工具按只读约束，不读进程环境里的其它沙箱变量放行
- [x] 9.2 Green：composer 发送携带 `workspaceId` + `sandboxMode`；选项不含 `danger-full-access`
- [x] 9.3 Red：已注册斜杠命令不进模型历史，且有回执
- [x] 9.4 Green：本地命令表（与 CLI 语义对照，不 import CLI）
- [x] 9.5 Red：两会话同时未决许可时，允许 A 只放行 A；点徽章打开的是 B 转录里那张卡，不是全局 Dialog
- [x] 9.6 Green：按会话 pending + 应答通道；host 注入边界表（工作区外写 / 批量删除）；桌面缺省路径审批结局不是「不可用」
- [x] 9.7 Red：侧栏在后台会话进入 `needs-input` 时标出，主列仍为另一会话

## 10. 资料库与连接器界面

- [x] 10.1 Red：资料库列表能区分已清理与可用；已清理不可取回成功
- [x] 10.2 Green：资料库表（名称 / 粗分类 / 时间 / 大小）接 `library.*`
- [x] 10.3 Red：连接器没有远程目录或购买入口
- [x] 10.4 Green：连接器三 tab（专家 / 技能 / 插件）；插件启用前展示 audit

## 11. Tauri 接线与打包

- [x] 11.1 壳 spawn sidecar、把 token 注入 WebView、退出时中止 run 并杀掉 sidecar
- [x] 11.2 Rust 无领域 invoke（机检：invoke 白名单只有窗口/对话框/更新器）
- [x] 11.3 按平台×架构切包说明；Linux 文档声明 webkit2gtk；不用 UPX 压 Node
- [ ] 11.4 Wire：本机跑通「新建工作区 → 配模型档案 → 两会话并行一句 → 审批卡片在对应会话」
- [x] 11.5 README：包体积目标、三端依赖、与 CLI 的关系（平齐、不共享 daemon）、如何导出对照 `topos report`

## 12. 层边界回归

- [x] 12.1 host / app 的层边界扫描进默认测试（覆盖动态 `import()`）
- [x] 12.2 app 测行为：审批归属、会话相位、斜杠命令、资料库墓碑——不断言文案抄本或 CSS 颜色
