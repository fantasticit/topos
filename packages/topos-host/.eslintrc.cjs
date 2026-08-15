/**
 * `@topos/host` 的 ESLint 配置。
 *
 * 本包是唯一的组合根消费点：允许 Node 内置与 `@topos/core`。
 * 禁止引 `@topos/cli`（GUI 后端不是 CLI 的 serve）。
 */
const NO_CLI_MESSAGE =
  '@topos/host 不得 import @topos/cli：桌面宿主自己装配组合根，CLI 的 serve 不是 HTTP 服务。';

module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      files: ['src/**/*.ts', 'test/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [{ name: '@topos/cli', message: NO_CLI_MESSAGE }],
            patterns: [{ group: ['@topos/cli', '@topos/cli/*'], message: NO_CLI_MESSAGE }],
          },
        ],
      },
    },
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
