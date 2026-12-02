/**
 * `@topos/plugin-document-render` 的 ESLint 配置：与其余插件包同一套，没有本包特有的规则。
 */
module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      files: ['**/*.css'],
      parser: require.resolve('eslint-plugin-topos/css-parser.cjs'),
      plugins: ['topos'],
      rules: { 'topos/no-raw-theme-token': 'error' },
    },
    {
      files: ['test/**/*.test.ts', 'test/**/*.test.tsx', 'src/**/*.test.ts'],
      plugins: ['topos'],
      rules: {
        'topos/no-weak-test': 'error',
        'topos/no-presentation-assertion': 'error',
      },
    },
    {
      files: ['src/**/*.ts', 'src/**/*.tsx', 'test/**/*.ts', 'test/**/*.tsx'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
  ],
};
