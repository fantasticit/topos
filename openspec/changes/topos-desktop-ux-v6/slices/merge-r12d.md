# R12d 合并内容冲突回执

本轮仅解决集成分支与 `codex/ux6-r12d` 的文件内容冲突，不新增产品能力、不操作 git index、不提交或推送。

## 合并策略

- `design.md`：完整保留集成侧热修、R12a/b/c、R13a/d 记录与合入侧 R12d 调查、续做裁决和实施说明。
- `control.ts`：同时保留会话解析期限与网络授权控制入口，自动合并的分派逻辑不回退。
- `manifest.ts`：同时保留公开目录解析与网络声明解析，沿用集成侧独立目录解析模块。
- `SkillCatalogPage.tsx`：保留集成侧隐藏标题、集合分段、可展开搜索、页头导入及范围/工作区控件；接入在线目录、来源筛选和原有目录卡片。分类与本地排序仅用于本地页签，避免在线目录出现重复排序；不恢复旧版 headingActions 或重复 actions。

关联场景为 37–42、121–124；本轮只确认冲突合并后的自动化行为，不新增场景完成声明。没有新增公共接口；R12d 新接口详见原回执。

## 本轮验证

- `pnpm --filter @topos/plugin-contract build` 与 `pnpm --filter @topos/plugin-node-api build`：通过。首次宿主检查读到旧 Node API 产物、缺少新增网络导出；核对 package exports 与源码后重建，宿主复验通过，无源码修补。
- 三包 `@topos/plugin-contract`、`@topos/host`、`@topos/plugin-skill` 的 `typecheck` / `lint`：通过。
- `pnpm --filter @topos/plugin-contract exec vitest run test/manifest.test.ts test/surface-bridge.test.ts`：45 条通过。
- `pnpm --filter @topos/host exec vitest run test/plugin-network.test.ts test/session-resolve.test.ts`：4 条通过，包含网络授权与会话解析期限。
- `pnpm --filter @topos/plugin-skill exec vitest run test/surface/hub-workflow.test.tsx test/surface/catalog-workflow.test.tsx test/surface/catalog-states.test.tsx`：6 条通过。
- Impeccable detector：技能页返回 `[]`；不是视觉验收。
- `git diff --check`：通过；四个冲突文件未残留冲突标记。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS check#r20261128043508844-bf8582`，delta 档、退出码 0，无 next。

## 待真机复核

技能页亮暗主题、窄窗页头换行、键盘路径、在线来源浏览与安装仍由指挥复核；本轮没有执行浏览器或原生应用视觉验收。原 R12d 回执中联网与系统凭证验证限制继续有效。git status 的 UU 状态需指挥在审阅内容后 git add 清除。
