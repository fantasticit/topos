/**
 * 插件向外伸手的存量登记（第二轮审计 S5 / S7）。**只许缩短，不许增长**；每一条必须仍然命中、
 * 理由写明为什么现在改不掉。判据本身不得放宽。
 */
const UI_INTERNAL =
  '直接引用 @topos/ui 的 features/* 或 platform/* 内部目录（启动台目录模型、模型与工作区列表契约）；公开面 @topos/plugin-ui-api 还没有提供这些类型与小部件，需先提升到公开入口（审计 S5）。';

export const UI_INTERNAL_DEBT: Readonly<Record<string, string>> = {
  'packages/topos-plugin-artifact/src/surface/library-surface.tsx': UI_INTERNAL,
  'packages/topos-plugin-artifact/src/surface/library/model/library-hierarchy.ts': UI_INTERNAL,
  'packages/topos-plugin-artifact/src/surface/library/ui/AppLibrary.tsx': UI_INTERNAL,
  'packages/topos-plugin-automation/src/surface/model/skill-assets.ts': UI_INTERNAL,
  'packages/topos-plugin-automation/src/surface/standalone-context.ts': UI_INTERNAL,
  'packages/topos-plugin-automation/src/surface/ui/AutomationCompose.tsx': UI_INTERNAL,
  'packages/topos-plugin-automation/src/surface/ui/AutomationEditor.tsx': UI_INTERNAL,
  'packages/topos-plugin-automation/src/surface/ui/AutomationPane.tsx': UI_INTERNAL,
  'packages/topos-plugin-automation/test/surface/ui/automation-card-identity.test.tsx': UI_INTERNAL,
  'packages/topos-plugin-automation/test/surface/ui/automation-editor.test.tsx': UI_INTERNAL,
  'packages/topos-plugin-automation/test/surface/ui/automation-menu-shape.test.tsx': UI_INTERNAL,
  'packages/topos-plugin-team/src/surface-activity/team-activity-data.ts': UI_INTERNAL,
  'packages/topos-plugin-team/src/surface-activity/TeamActivityPanel.tsx': UI_INTERNAL,
  'packages/topos-plugin-team/src/surface-activity/TeamActivitySurface.tsx': UI_INTERNAL,
  'packages/topos-plugin-team/src/surface-cards/MemberCardsApp.tsx': UI_INTERNAL,
  'packages/topos-plugin-team/src/surface/OwnerSummonCatalog.tsx': UI_INTERNAL,
  'packages/topos-plugin-team/src/surface/service.ts': UI_INTERNAL,
  'packages/topos-plugin-team/src/surface/standalone-context.ts': UI_INTERNAL,
  'packages/topos-plugin-team/src/surface/standalone.tsx': UI_INTERNAL,
  'packages/topos-plugin-team/test/surface-activity/team-activity-data.test.ts': UI_INTERNAL,
  'packages/topos-plugin-team/test/surface-activity/team-activity-panel.test.tsx': UI_INTERNAL,
  'packages/topos-plugin-team/test/surface-activity/team-dag-geometry.test.ts': UI_INTERNAL,
  'packages/topos-plugin-team/test/surface/owner-summon-catalog.test.tsx': UI_INTERNAL,
};

export const PLATFORM_PATH_DEBT: Readonly<Record<string, string>> = {
  'packages/topos-plugin-team/test/surface/agent-builder-modal.browser.test.ts':
    '浏览器用例把 @topos/ui 与 @topos/plugin-ui-api 别名到 topos-ui/src、topos-plugin-ui-api/src，是用例自己的构建配置，应改走 vite 配置里的统一别名（审计 S7）。',
};

export const REPO_LEVEL_DEBT: Readonly<Record<string, string>> = {
  'packages/topos-plugin-trajectory/test/trajectory-theme.browser.test.ts':
    '浏览器用例直接引仓库级构建脚本 tools/vite-embedded-surface.mjs；应由包内 vite 配置转引（审计 M4 / S7）。',
};

export const CROSS_PLUGIN_PATH_DEBT: Readonly<Record<string, string>> = {};

export const SHARED_NAMESPACE_DEBT: Readonly<Record<string, string>> = {};
