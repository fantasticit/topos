# 技能详情启动对话关闭时序：独立只读审查

审查日期：2026-11-05。工作树：`/tmp/topos-fix-skill-dialog-dismiss`。基线 `origin/main=6afe897bc474151b0b58b9c16e273e0862bf9f8d`，当前 HEAD `fb8a303d77d51f5a0cf7adc8bfd062c75ad77023`；包含相对基线的设计提交，以及当前未提交的实现与两份测试变更。本报告未读取其他 agent 报告，未修改业务代码，未启动服务，未操作图像生成。

## 结论

**未发现需要修改实现的 must-fix 缺陷。** 关闭状态、两个启动入口和异常捕获的接线一致，新增 jsdom 回归实际运行通过。**完整界面验收尚未通过**：缺少规则要求的原生桌面端亮、暗、窄窗口证据与对应构建 SHA；这不是浏览器夹具能够替代的证据。

## 实现与调用链

- `packages/topos-plugin-skill/src/surface/standalone.tsx:116-119` 的启动处理器先排入清除 `selectedName` 的 React 状态更新，再调用 `service.use(...).catch(fail)`，关闭不依赖请求成功或 Promise 返回。这里的“先关闭”指先更新关闭状态，实际 DOM 提交和组件关闭动画仍由 React/antd 完成，并非同步卸载承诺。
- 卡片菜单 `standalone.tsx:224` 与详情 `standalone.tsx:236` 复用同一处理器。`SkillDetail` 的可见性只由 `item !== undefined` 决定，清除选择即令 `open=false`。普通取消仍只清选择，不创建对话。
- `skill-surface-service.ts` 的 `use` 是 async 方法，调用公开 `conversation.create` 并保留原来的 `@skill{名称}` prompt。即使底层客户端在调用时同步抛错，也会成为该 async 方法的拒绝，被新增 catch 捕获；错误复用已有目录 Alert，没有新增平台依赖或状态来源。
- 真实嵌入入口 `surface/embedded.ts` 直接导出 `mountSkillSurface`；修改在实际产品入口上。宿主 `app/routing/surface-retention.tsx` 的 `RetainedSurfaceFrame` 用 hidden+inert 保留内容，未卸载；`SkillDetail` 的 Modal portal 位于保留根外，单纯隐藏根确实不能替代关闭其状态。本次修复没有为平台加入插件特判。

## 测试区分力

- 新 jsdom 第一条先保持 `conversation.create` Promise 未决，在 resolve 前等待 dialog 消失，同时确认目录卡片仍在，之后再次打开。它能区分“等待请求返回才关闭”和“靠目录卸载让弹窗消失”这两类错误；并检查了发送的技能引用。
- 第二条拒绝首次请求，要求出现 Alert、详情消失，并从同一技能再次启动。它覆盖异常捕获、失败后重试与旧详情不残留。未断言错误文案。
- 浏览器新增用例装载真正的嵌入式构建，创建请求直接隐藏插件根而保留挂载，在 WebKit、Chromium 参数组中检查 body portal 隐藏、prompt 正确，以及恢复根后能重新打开。它针对原始保留页面失效形态，而不是仅检验节点被父容器遮蔽。
- 限制：本审查没有启动浏览器测试自带的 HTTP 服务，因此没有重新运行这两个引擎；也没有运行变异检验（审查要求禁止修改代码），不能将上述静态区分力分析写成“已实测杀死变异”。新增回归未单独通过菜单触发，也未直接断言导航后输入框焦点；共用处理器可静态核对，但这些完整交互仍留待原生验收。

## UX 初稿与验收门槛

- 已直接查看 `assets/design.png`。图内 S1 明确点击先关闭详情再发起新对话，S2 明确失败提示、重试和取消；设计与当前行为一致，沿用既有布局和组件。
- `design.md` 和 `specs/skill-dialog/spec.md` 都内嵌该图，设计源 `assets/design.html` 已归档。
- `git show HEAD` 证明 `fb8a303d7` 仅提交图片、设计源与 design/spec/tasks 五个文件；实现仍在后续工作树变更中，符合“初稿与 spec 独立提交后再实现”的可审查结构。文件时间也一致：图片 01:27:02、设计提交 01:27:03、实现文件 01:28:51（-0800）；时间戳仅为辅证，未当作 git 历史的替代。
- `tasks.md` 仍将“初稿图片和 spec 独立提交”留空，实际提交已存在，交付前应同步清单；不是实现缺陷。
- 当前 change 的 assets 只有 `design.html` 和 `design.png`，没有原生桌面端截图/录屏、亮暗与窄窗覆盖、拍摄构建 SHA。按 `control/rules/ux-design-workflow.md`，`review/device-acceptance` 当前不能判 pass；浏览器夹具通过也不能补足。

## 本次实际验证

- Sumi `context`：已查询实现与两份测试的适用约束。
- `pnpm --filter @topos/plugin-skill exec vitest run test/surface/skill-dialog-navigation.test.tsx`：退出码 0，1 个文件、2 条测试通过，耗时 1.98 秒。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：退出码 0，`PASS check#r20261105093206561-250d85 tier=delta`。
- Impeccable context 已执行；对改动 TSX 执行 detector 返回 `[]`。这仅是机械扫描，无原生画面与焦点验收含义。
- 未重跑整个包、全仓测试或双引擎浏览器组；不据此声称这些检查通过。
