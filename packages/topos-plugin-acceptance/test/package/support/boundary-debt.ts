/**
 * 插件向外伸手的存量登记（第二轮审计 S5 / S7）。**只许缩短，不许增长**；每一条必须仍然命中、
 * 理由写明为什么现在改不掉。判据本身不得放宽。
 */
export const UI_INTERNAL_DEBT: Readonly<Record<string, string>> = {};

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
