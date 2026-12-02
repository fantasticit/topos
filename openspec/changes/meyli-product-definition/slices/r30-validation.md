# R30a 验证记录

日期：2026-11-30（任务日期）。源码基线 `d7d0fef4b`。本轮只新增 `specs/r30/` 和本 change，未改已有跟踪文件，未提交。

## 已取得的证据

- `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm specs/r30/boundary.md`：退出码 0，「边界约定：已确认」。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js doctor`：退出码 0，PASS；有工作区 hook 未信任及既有环境/治理提示。本轮未改 hook 或守卫，显式查询 task/context 并执行检查。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：delta，退出码 0，`PASS check#r20261201040700811-2fccdd`，边界已确认，无 next。五条 protected-paths 信息涉及已有分支相对检查基线的路径；本轮 `git status --short` 仅两个新增目录，没有修改这些路径。
- Python 逐项验证 Markdown 与 HTML 本地相对链接存在、11 张 PNG 可解码、新文件无真实用户名/主目录：断言通过。图像字节 SHA-256 与尺寸见 [清单](../assets/image-manifest.json)。
- 已实际查看 11 张图的汇总及重点全图，修正专家归档按钮折行、设置示意范围、专家窄窗截断。最后的专家窄窗为 430×1600 CSS px；其它窄窗 430×1100，桌面 1300×1100，DPR 2。没有使用错误视口或首次临时截图。

## 图稿渲染经过与限制

四份 HTML 直接链接现有 tokens.css、品牌字体与图标。亮暗由根 `data-scheme` 分别渲染，无伪造暗色区域。CLI headless Chrome 首次以 SIGABRT 退出，系统崩溃记录只证明 abort，未据此断言具体根因；ego-browser CLI 另报系统服务连接失败。没有提权或修改浏览器保护。最终通过可用的原生 Chrome / DevTools 视口与截图命令导出实际渲染 PNG。

`impeccable detect --json` 对四份 HTML 返回退出码 2，均为 warning：项目既有字体的 overused-font，以及三处异常提示静态侧边线的 side-tab。保留理由：本轮沿用项目设计语言，不另造字体体系；侧边线用于静态异常分组并配有明确文字，不靠颜色或动效表达状态。此结果不记为「机检全绿」。没有修改检测器或规则。

R30-03 的无旧角色状态是图稿内独立示意，实际产品应与非空列表互斥；R30-04-states 是状态板，不在产品同屏并列。R30-05 的关于页区域是标语修改局部示意，不表示将关于内容塞进通用设置。后续实施仍保留真实路由与页面归属。

## 未执行与下一阶段

没有真实主模型调用、CLI 执行、数据迁移、删除 UI/RPC、既有文档脱敏改写或真机运行。没有运行产品全量测试，也没有变异检验，因为本轮没有行为代码改动。PNG 只证明设计源已被浏览器渲染，不证明键盘、授权、存储兼容、模型依据或原生效果已经通过。

设计为 v1 初稿 / 待评审，用户确认的是产品边界，不能扩写为图稿已获确认。R30a 不代表 M0 达成，PR #448 未合并。执行引擎 P1–P4 与条款核实留在后续路线。
