# 验证记录

## 行为与接线

- `pnpm --filter @topos/app test`：375 个测试文件、2675 条用例通过。
- `pnpm --filter @topos/app exec vitest run test/features/capabilities/ui/capability-pane.test.tsx test/features/capabilities/ui/capability-model-dialog.test.tsx test/integration/capability-wire.test.tsx`：35 条相关用例通过。
- `pnpm --filter @topos/app exec vitest run --config vitest.browser.config.ts test/integration/capability-model-dialog.browser.test.ts test/integration/capability-scroll.browser.test.ts`：4 条浏览器用例通过，覆盖焦点恢复与卡片内外滚动接力。

## 静态检查

- `pnpm --filter @topos/app typecheck`：通过。
- `pnpm --filter @topos/app lint`：通过。
- `pnpm --filter @topos/app build`：通过；保留既有大分块警告。
- `impeccable detect` 对本次插件界面文件执行一次检测：零项发现。

## 变异检验

两次临时变异均被用例杀死：删除模型配置弹窗保存时的持久化调用，“选择后等待保存”和“保存失败时保留弹窗”失败 2 条；把失败分支改成继续并最终关闭弹窗，“保存失败时保留弹窗”失败 1 条。两次均按 SHA-256 校验逐字节还原，`restored=True`。

## 视觉验收

- 亮色 1200px：三列卡片等高，插件图标逐项可辨，模型摘要与启停操作位于同一操作区。
- 暗色 430px：模型配置弹窗未超出视口，标题保留插件身份，选择器、说明和操作按钮完整可见。

## 独立评审

独立评审发现并复核了保存失败、焦点恢复、保存中关闭、只读入口、固定原因可访问性、空操作区和三列布局等问题。修正后复审结论为无剩余阻断项，`disposition: ship`。
