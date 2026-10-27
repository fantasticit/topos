/** 日历插件：浏览器与 Node 边界、React 与测试质量门禁。 */
module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { node: true, es2022: true },
  overrides: [
    {
      files: ['src/surface/**/*.{ts,tsx}'],
      env: { browser: true, node: false },
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      settings: { react: { version: '19.2' } },
      rules: {
        'react/react-in-jsx-scope': 'off',
        'react/prop-types': 'off',
        'no-restricted-imports': [
          'error',
          { patterns: ['@topos/app*', '@topos/host*', '@topos/cli*', 'node:*'] },
        ],
      },
    },
    {
      files: ['src/**/*.ts'],
      excludedFiles: ['src/node/**/*.ts'],
      rules: {
        'no-restricted-imports': ['error', { patterns: ['node:*'] }],
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: '@topos/core',
                allowTypeImports: true,
                message: '浏览器入口只允许导入 core 类型。',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['test/**/*.{ts,tsx}'],
      env: { browser: true },
      plugins: ['topos'],
      rules: { 'topos/no-weak-test': 'error', 'topos/no-presentation-assertion': 'error' },
    },
    {
      files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
    {
      files: ['**/*.css'],
      parser: require.resolve('eslint-plugin-topos/css-parser.cjs'),
      plugins: ['topos'],
      rules: { 'topos/no-raw-theme-token': 'error' },
    },
  ],
};
