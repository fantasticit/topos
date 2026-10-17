/**
 * `@topos/document-render` 的 ESLint 配置。
 *
 * 与插件包同一套：共享基座 + 测试质量门禁 + 禁占位内容。本包只在 Node 侧跑（sidecar 与命令行），
 * 不进 webview，所以不像 `@topos/doctor` 那样切出一个零 Node 依赖的半边。
 */
module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      files: ['test/**/*.test.ts', 'src/**/*.test.ts'],
      plugins: ['topos'],
      rules: {
        'topos/no-weak-test': 'error',
        'topos/no-presentation-assertion': 'error',
      },
    },
    {
      files: ['src/**/*.ts', 'test/**/*.ts'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
  ],
};
