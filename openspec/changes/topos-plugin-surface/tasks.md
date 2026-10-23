# 任务

**这份清单由主 agent 维护，施工的 subagent 不要改它**（三个人同时改一份 md 必冲突）。各自在报告里交代进度。

## 波 1（并行）

### D1 接上通用呈现层（L0）

- [ ] core 侧：让插件发得出携带 `display` 的扩展事件；`extensionEventType(pluginId, name)` 有真实生产调用者
- [ ] 六个官方插件各挑**一个**最该被看见的事件先发，不做全量迁移
- [ ] `plugin-vision` 生成的图在转录里看得见（`plugin-vision/tasks.md:6.3` 悬着的那条）
- [ ] `create-topos-plugin/SKILL.md` 补一节讲 L0——今天那份技能一个字都没提，照它写出来的插件必然又是哑巴
- [ ] 判据：`grep 'display'` 在插件源码里不再零命中

### D4 插件自带清单（**波 1b，等后台作业与上下文那两位收工再起**）

- [ ] 工具中文名 / 色调 / 图标 / assignee 标签 / `PLAIN_TOOL_OUTPUT` / 入参取标题函数，由插件包导出纯数据清单
- [ ] 组合根收集 → 控制面一条 RPC → app
- [ ] app 那六张表退化成**兜底**，不删
- [ ] 图标键闭集与 `AgentIcon.tsx` 的 `Record<AgentIconKey, LucideIcon>` 编译期双向咬合**必须保住**
- [ ] `tool-labels.test.ts` 判据从「app 的表全不全」改成「插件自己说全了没」，覆盖面不许缩小

### D6 主题做成 `@topos/plugin-app-theme`

- [ ] 建包（照 `@topos/plugin-vision` 的模子）
- [ ] schema 加 `fonts.sans` / `fonts.mono` / `typeScale`（可选覆盖，不接管全局偏好）/ `radius` / `tones`
- [ ] 等宽字体 23 处写死收敛到 token
- [ ] `hero` 接产物引用（模型 `image_generate` 画得出图）
- [ ] 模型改得动字体字号（**另一件工具**，不往 `theme_apply` 上堆参数）
- [ ] 顺带补 `control/rules/frontend-theming.md` 那条禁令的机检（今天是文档里的两条 grep，手工的）
- [ ] 判据：主题包摘掉后界面**退回内置样式**而不是崩

### D3 外来 JS（L2）——四件同轮，缺一不算完

- [ ] `window.__TOPOS_TOKEN` 换成一次性握手票据（**不许拆出去单独上线**）
- [ ] 设一条真的 CSP（今天 `csp: null`）
- [ ] Rust 侧注册自定义协议，只吐已授信插件目录下的文件；路径解析与沙箱同等待遇
- [ ] 把「外来 JS 拿得到什么」写清楚——**不许留下"看起来像隔离"的东西**

## 波 2

- [ ] D2 座位目录（依赖 D1）
- [ ] D7 RPC 注册表（含干掉 `fake-host.ts:62` 那个兜底 `return {}`）

## 波 3

- [ ] D5 协议搬回插件（5 个事件接口、12 条 `KNOWN_EVENT_TYPES`、4 个 `protocol/` 文件；双发窗口要有**写死的终止判据**）

## 可砍

- [ ] D8 预览座位（唯一一条是加新能力而非拆耦合的；入口与座位同轮，没入口不算完）

## 已知口子

- `topos-pluggable-core/proposal.md:26` 那张表写着插件能注册「app 组件」，**扩展面上没有这个口子**，D1/D2 落地后要改写
- `desktop-theme-tools.ts:1-24` 的两条「主题为什么不做成插件」的理由写于插件还是子进程的年代，**今天都不成立**
- `control/rules/frontend-theming.md` 的颜色字面量禁令**没有任何机检**；字号靠「上一轮清光 167 处」这个一次性事实，没有东西防它长回来
