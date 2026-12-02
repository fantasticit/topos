# R30 浏览器复验：启动修复

范围：仅测试基础设施与夹具变异；不改产品代码、依赖、守卫，不提交。沿用已确认的五类边界。本记录不宣布 M0 达成。

## 证据与根因

输入是指挥提供的只读 `device/r30/b.log`，没有修改该文件。该日志末尾记录 11 条浏览器用例全部失败，直接错误都是 `browser.newPage: viewport.width: expected integer, got string`，产品断言未执行。

- 视口：查询参数和调用者使用字符串宽度，直接传入 Playwright；创建页面即被拒绝。
- 依赖扫描：Vite root 是仓库根，未指定 `optimizeDeps.entries`，于是扫描仓内所有 HTML。其它预览的 `@/member-activity.js` 被 R30 的应用别名解析到错误目录，实际产生 ENOENT。后续服务关闭时的 outdated 请求是连带日志，不能据此断言产品失败。
- 端口：原代码已经在 `listen()` 后读取 Vite 的实际 URL，未写死访问 5173；但本地 Vite 6.4.3 的 `startServer` 对首次 `port: 0` 使用默认端口回落，导致“5173 被占用”提示。原端口回落不是该日志中 11 条用例直接失败的原因，仍应修复，避免占用开发服务器端口。

R29 提供了现成的模块别名和真实组件测试方式；当前检出的 R29 同样没有限定 `optimizeDeps.entries`，因此不把“参考 R29”误写成它已有这项配置。

## 修复与真实接线

- `tools/r30-browser-support.mjs` 承载 R30 专用启动与页面选项，浏览器入口实际调用这些函数，未改 R29。
- 直接调用 Vite 公开的 HTTP 服务 `listen(0, '127.0.0.1')`，由内核分配端口；等待监听回调后读取 `httpServer.address()`。保留原始监听错误，不伪造地址。
- `optimizeDeps.entries` 仅包含 `tools/r30-surface.html`。没有禁用扫描，没有为其它预览增加错误别名豁免。
- 将视口宽度转换为数值；URL 查询参数继续保持字符串。
- 原浏览器脚本的 13 个 `assert` 调用经 AST 比对与修复前一致；没有放宽、删除产品断言。
- 夹具增加三种显式变异：`overlap` 令输入框与简报重叠；`draft` 在生成回执时错误清空草稿；`expert` 将原专家导航到替代会话。只在测试查询参数中启用，产品代码没有这些开关。

## 沙箱内验证

- 启动回归用例 Red：原行为 4 条均失败，包含真实 Vite 扫描复现 ENOENT；修复后 4 条均通过。扫描使用真实 R30 导入图及现有依赖，不是只断言配置字面量。
- 三次独立回退变异：固定端口、删除入口限制、恢复字符串视口，各导致 1 条失败。每次 finally 逐字节还原并核对哈希；还原后 4 条重新通过。
- 新旧产品断言 AST 比对：13 个调用一致。夹具经 Vite/esbuild 转译，JS 语法及相关工具 ESLint 检查通过。
- 完整浏览器命令已尝试，但沙箱拒绝回环监听，返回 `listen EPERM`，11 条均未进入产品断言；**不记为浏览器通过，也不记为杀死浏览器变异**。
- Sumi delta、隐私扫描等最终结果见本目录的验证输出；真实端口占用并存、浏览器渲染、三种浏览器变异仍需指挥沙箱外复验。

证据：[启动自检](../assets/r30-evidence/startup-green.log)、[回退变异与还原哈希](../assets/r30-evidence/startup-mutations.json)、[沙箱浏览器限制](../assets/r30-evidence/startup-browser-sandbox.log)、[检查回执](../assets/r30-evidence/startup-checks.json)。没有复制原日志中的私人路径与用户名。

## 指挥运行命令

已构建的依赖可以继续使用；本次只改 tools 和记录。先运行正常路径，确认不再出现其它预览的 dep-scan ENOENT，也不再有视口参数错误。

```sh
node --test tools/r30-browser-support.test.mjs
node --test tools/r30-browser.test.mjs
```

三条变异命令预期退出码非零，且必须分别命中重叠、草稿保留、原会话导航断言；端口、浏览器缺失、依赖扫描或其它启动失败不算有效变异。

```sh
R30_MUTATION=overlap node --test --test-name-pattern='light 430' tools/r30-browser.test.mjs
R30_MUTATION=draft node --test --test-name-pattern='light 430' tools/r30-browser.test.mjs
R30_MUTATION=expert node --test --test-name-pattern='专家打开原会话' tools/r30-browser.test.mjs
```

已有 WebKit 时可追加 `R30_BROWSER=webkit node --test tools/r30-browser.test.mjs`。本轮没有安装浏览器或依赖。

## R33 追加更正（2026-11-30）

本文保留历史。定义句、品类、对外第一句为「草案，用户未批准（2026-11-30 否定）」，不得作为裁决；交班简报首屏「用户已撤销（2026-11-30）」，旧实现与验证不表示继续授权。撤销清单与本轮证据见 [r33.md](r33.md)。
