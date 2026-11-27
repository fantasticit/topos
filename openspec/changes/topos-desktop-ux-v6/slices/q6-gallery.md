# Q6 第二阶段 gallery UX 初稿回执

2026-11-27。完成 16 个主要界面的真实组件初稿，覆盖 G17、G22–G25、G29、G32、G34、G38、G40、G58、G61–G65、G69、G70 的本机界面设计。订阅多账号不在范围。此回执不修改上一轮能力层完成度，也不宣称已实现尚缺能力。

## 完成范围与入口

全部 16 个入口、场景 id 和逐页 Cindy 参照见 [UX 索引](../specs/q6-catalog-import/ux/index.md)。平台共 9 个入口：catalog、package、model-import、migration、storage、usage、about、diagnostics、retirement。插件共 7 个入口：技能目录/正文/差异、伙伴包导入、本机推理/收藏、入口政策、壁纸、其他工具历史、运行入口扩展包。

旧 `specs/q6-catalog-import/ux/*.html` 共 16 份已删除。改用真实 `AppShell`、`AppSidebar`、`SettingsShell`、`CollectionShell`、`SettingsGroup/SettingsRow` 和 antd。没有新增生产注册、设置 surface、RPC、存储或网络请求；没有改产品页面行为。样例均为确定性本地夹具，仅用于本轮明确授权的 gallery。

默认主态有内容；审阅工具和 URL 提供 main/empty/loading/error/disconnected 五态及亮暗切换。集合中打开详情/包检查，设置中打开来源、维护、更新与诊断确认，伙伴从侧栏分区和主对话进入包导入，运行包从运行时详情进入。页签、选项、搜索、弹窗、选择、取消和局部演示状态可操作；不把内存演示说成真实保存成功。

## 预览接缝（仅 gallery）

`packages/topos-app/gallery/q6-preview.html` 为统一真实壳承载器；`view` 选择平台稿。`entry` 只允许同源 `/@fs/.../gallery/q6-preview.mjs` 模块，由 Vite 的工作区文件范围提供访问。

插件自己的 `gallery/q6-preview.mjs` 导出 `createPreview(kit)`，返回 `{title,description,placement,Component,sidebar?,navigationTitle?}`；kit 注入当前 React、antd、公开 `@topos/ui/v6.js` 和演示助手。7 个插件都消费这一预览接缝，插件无需 import app 内部、无需新增浏览器依赖；平台代码不含具体插件 id、品牌或领域分支。这不是新的生产贡献协议，也不是对 manifest 的替代。

所有新代码单文件有效行数不超过 500，按原 lint 复杂度/函数长度要求整理；未修改守卫、依赖清单或锁文件，未提交。

## 验证

- `pnpm --filter @topos/app typecheck`、`lint` 通过。
- 七个插件 `@topos/plugin-history-import`、`@topos/plugin-local-inference`、`@topos/plugin-app-theme`、`@topos/plugin-skill`、`@topos/plugin-memory`、`@topos/plugin-companions`、`@topos/plugin-external-agent` 分别执行 `typecheck` 和 `lint`，均通过。
- 包原 lint 脚本不一定包含 gallery，因此额外执行 `pnpm exec eslint packages/topos-app/gallery/q6-*.tsx packages/topos-app/gallery/q6-preview.css packages/topos-plugin-*/gallery/q6-preview.mjs --max-warnings=0`，并对 7 个插件模块逐个 `node --check`，通过。MJS 模块未被各包 TypeScript 程序纳入；其脚本语法与 lint 已显式检查，运行期渲染仍待浏览器核对。
- 类型检查最初发现 UI/公共契约的旧 dist，局部重建 `@topos/plugin-ui-api`、`@topos/ui`、`@topos/plugin-contract` 后复核通过。新伙伴包缺 node_modules，使用当前已安装的本地缓存链接验证，没有下载安装依赖、没有改锁文件。
- `impeccable detect --json` 执行一次，退出码 0；2 条圆角建议已改为现有 radius token。自有 CSS 使用语义颜色与字号 token；没有引入亮暗色板或字面量颜色。
- `git diff --check` 通过；`sumi run check` delta 档通过，边界已确认。交付前以最终执行结果为准。
- 没有核心逻辑或产品行为变化，按 testing.md 的静态界面规则不新增表现层断言、不跑 Vitest 或变异；没有跑全仓测试。

## 未完成与真机审阅

本轮尝试启动现有 Vite 开发服，沙箱拒绝监听 `127.0.0.1:5173`（EPERM），未重复尝试同一监听。原开发插件同时尝试构建 sidecar，发现未重建的其他公共 API 声明；这是原启动路径，不是 gallery 调用真实宿主。没有为此扩展产品修复范围。

浏览器工具可用，但本轮开发服未能监听，因此没有本轮渲染截图，不能声称亮暗/窄窗视觉已通过。指挥须按索引逐张截图对照 Cindy；核对 1280×800、580×800、主题首帧、长路径、表格横向滚动、Tab/Enter/Esc、模态返回焦点与减少动态/透明。Cindy 无对应完整截图的新增流程仅以其源码机制与当前壳推导。

无新增功能裁决问题。下一步是指挥视觉审阅；通过后再把界面接到真实能力。本轮样例、进度、版本、目录及诊断材料不得直接搬入产品数据层。

## 第一轮审阅返工（D3）

指挥提供 `device/gal/q6-57…72-{light,dark}.png`；已逐张看完 32 张，并核对 report.tsv 的 16 个入口，正文均非空且页面错误列为空。旧图仅是修前证据，不充当返工后的截图。

- 同步：已尝试 `git merge --ff-only codex/desktop-ux-v6`，写 ORIG_HEAD 被沙箱拒绝，未重试；只读核对当前 HEAD 与目标均为 `866fbbeac`。
- 壳高度：真实 AppShell 的 height:100% 依赖父级，原画廊 AntdApp 高度未定义，导致侧栏随内容收缩到约 418px。新增 `.q6-app` 满视口包装，补入真实应用原有 `ui-material.css`，主内容与设置滚动区给右下工具留空间。
- 侧栏身份行：共用 `sidebar.module.css` 的第一颗按钮改为 `flex:1/min-width:0/width:auto`，不再用 block 宽度挤压两颗图标按钮。属于共用布局修复，不改身份或设置业务。
- 设置图标：画廊用稳定 key 和显式语义图标，不把中文标题误作 key 而全走滑块后备图标；平台未新增具体插件知识。
- 焦点：共用 `SettingsShell.tsx` 删除“查找第一个 button”路径，改为当前可见内容的输入/操作，没有控件时聚焦内容容器；存在上层浮层时不抢焦点。画廊 Modal 统一复用 AppModal，显示后聚焦内容而不是关闭图标；仅画廊记录键盘/指针模态，程序性按钮焦点不绘制键盘环，Tab/方向键等立即恢复原 focus-visible。
- 列表密度：插件主态由三行占位改为 8 项真实语义的中文夹具名称、图标和启用分组；开关与分组共用同一内存状态。开关采用 antd 既有信息强调色 token，文字与圆点使用既有前景 token；不在组件写颜色字面量，主按钮与背景维持中性。
- 普通说明：note() 的 info 分支改中性说明文字，warning/error 继续表达真实状态语义，不全局改写 antd 的 info。其他工具历史中的品牌改为“梅莉任务文件”；工作区、目录和用户改为中文语义样例。
- 入口：新增静态 glob 注册七个 owner 的预览模块，保留旧 /@fs 地址兼容，新增相对 module key；右下工具可选择全部 16 个场景。没有另开预览服务配置、没有新增依赖、没有连接真实数据。

### 本轮验证

- 新增设置焦点行为用例先运行：2 条失败，实际焦点均在返回按钮；修正后该文件 5 条通过。
- `pnpm --filter @topos/app exec vitest run test/app/composition/settings-registration.test.tsx test/app/composition/settings-contribution-navigation.test.tsx test/app/composition/plugin-config-navigation.test.tsx test/shared/ui/collection-interactions.test.tsx`：4 文件 9 条通过。只测焦点、导航与保留行为，不断言文案/颜色。
- `pnpm --filter @topos/app typecheck`、`lint` 通过；七个插件包 typecheck/lint 按受影响范围逐包复核，新增 gallery 的显式 ESLint 与七个模块 `node --check` 通过。
- `impeccable detect --json` 针对返工文件执行一次，输出 `[]`，退出码 0。`git diff --check` 通过。
- 使用常规 Vite 配置做入口构建，输出到 `/tmp/q6-gallery-review-build`，未改产品构建输入或专用配置。10975 个模块转换，退出码 0；产物含主入口和七个 owner 模块的 8 个预览 chunk。第三方预览 SDK 的既有 eval 与大 chunk 警告保留，不扩展本片去优化整个应用。

可复现构建命令（仓库根目录）：

```sh
node --input-type=module <<'JS'
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const { build } = await import(pathToFileURL(path.resolve('packages/topos-app/node_modules/vite/dist/node/index.js')));
await build({ configFile: path.resolve('packages/topos-app/vite.config.ts'), root: path.resolve('packages/topos-app'), build: { outDir: '/tmp/q6-gallery-review-build', emptyOutDir: true, rollupOptions: { input: path.resolve('packages/topos-app/gallery/q6-preview.html') } } });
JS
```

浏览器验证：本轮 Ego Lite 启动失败（退出码 4，沙箱系统服务连接被拒），没有重复尝试、没有请求扩大权限。没有修后渲染截图；构建通过不等于视觉复审通过。请指挥沿索引的相对入口复拍亮暗与窄窗，重点核对满高侧栏、身份行、图标、初始焦点、键盘环、列表密度和滚动到底的主操作。Sumi 最终检查按本轮最后一次输出记录。

最终 Sumi：`check#r20261127065937845-f83229`，delta 档 PASS、退出码 0、边界已确认，无阻断 next。八个受影响包的 typecheck/lint 均通过；未提交，锁文件未修改。
