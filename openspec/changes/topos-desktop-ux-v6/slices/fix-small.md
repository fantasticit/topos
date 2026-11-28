# fix-small 实施回执

## 范围与结果

- 首条命令已执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`，输出“边界约定：已确认”。仅处理指挥指定的两项小修；未提交、未推送、未新增依赖或改 lockfile。
- 场景 002：修复历史编辑重发回归测试的入口。R14a 已将最后一条用户消息的编辑放到独立按钮，旧测试仍查找已移除的菜单项。先复现 7 条中 1 条失败，再改走真实“编辑消息”按钮；保留只修订一次、重试两次重发使用相同 operationId 的行为断言，未改产品实现或恢复旧菜单。
- 场景 037：公开技能卡片打开 HubDetail 后，真实调用 `skill.hub.detail`，并行读取版本列表，以详情当前版本初始化选择；读取对应版本的已校验预览，渲染 SKILL.md 和文件清单。选择历史版本时清除旧预览，安装继续提交所选预览的 previewId，避免安装旧版本。详情/预览失败提供原因与重试；版本列表失败保留当前版本预览并可重试；迟到回包不会覆盖当前安装凭据。
- 事前设计复用 R12d 结构稿，具体引用与交互约定已先写入 design.md、specs/s4-skills/spec.md、tasks.md。未改变页面布局、CSS、主题、网络授权或安装作用域。

## 公共接口

没有新增或修改公共接口。`skill.hub.detail` 现有契约只返回 HubSkill 元数据，不能直接读取包内正文。抽屉用它确定真实详情和版本，再沿用 `skill.hub.versions` 与 `skill.hub.preview` 读取版本、SKILL.md、文件清单及固定安装凭据；不把未校验远程 Markdown 当作可安装包。安装、更新、卸载仍走已有插件公开控制契约。

## 验证记录

- 修复前：历史重发目标用例因旧菜单不存在而失败；新增公开调用断言使 hub-workflow 的 2 条中 1 条失败；新增详情行为用例在旧实现下 3 条均失败。
- `pnpm --filter @topos/app exec vitest run test/features/conversation/ui/tasks/task-management-wire.test.tsx`：7/7 通过。
- `pnpm --filter @topos/plugin-skill exec vitest run test/surface/hub-detail.test.tsx test/surface/hub-workflow.test.tsx test/hub.test.ts`：17/17 通过，包含真实临时目录中的安装、正文读取、卸载闭环。
- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/app lint`：退出码 0。
- `pnpm --filter @topos/plugin-skill typecheck`、`pnpm --filter @topos/plugin-skill lint`：最终均退出码 0；首次 lint 发现新增测试的 curly 格式问题，已修复。
- 变异：将预览版本改成卡片旧版本，详情用例 5 条中 3 条失败；使用备份字节还原并核对一致，再跑 17 条全部通过。变异未保留在源码中。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：delta PASS，编号 `check#r20261128054011468-1be8f6`；只有保护路径信息提示，无 next。最终回执写入后再执行一次。
- 最终补跑 `pnpm --filter @topos/app exec vitest run test/features/conversation/model/history-actions.test.ts test/features/conversation/ui/tasks/task-management-wire.test.tsx`：12/12 通过；两包合计 29 个相关用例通过。
- 未跑全仓测试。无样本版本号或供应商数据进入产品；数字仅在测试夹具内。

## 未完成与真机验证

没有需指挥裁决的接口阻塞。未在原生桌面窗口及真实在线来源上实测；由指挥汇聚后验证亮/暗/窄窗、键盘选择版本、加载与网络失败恢复、SKILL.md 长文及文件清单、所选版本安装结果。夹具测试不代表真机视觉验收或供应商在线可用性。
