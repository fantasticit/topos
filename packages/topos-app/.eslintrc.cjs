/**
 * `@topos/app` 的 ESLint 配置。
 *
 * 界面只认 `@topos/core/protocol` 与控制面客户端。禁止引 CLI、host 运行时、
 * Electron、`@ant-design/x` 聊天 SDK，禁止直接碰 node:fs / Tauri fs。
 */
const NO_CLI = '@topos/app 不得 import @topos/cli。';
const NO_HOST = '@topos/app 不得 import @topos/host：界面经 JSON-RPC / 信封访问宿主。';
const NO_CORE_NODE = '@topos/app 只许 import @topos/core/protocol，不得引运行时 Node 入口。';
const NO_FS = '界面进程不得写 AGENT_HOME，也不得直接碰 node:fs / Tauri fs。';

module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: true, es2022: true },
  parserOptions: { ecmaFeatures: { jsx: true } },
  settings: { react: { version: '19.2' } },
  overrides: [
    {
      files: ['src/**/*.{ts,tsx}'],
      env: { node: false },
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      rules: {
        'react/react-in-jsx-scope': 'off',
        'react/prop-types': 'off',
        'no-restricted-imports': [
          'error',
          {
            paths: [
              { name: '@topos/cli', message: NO_CLI },
              { name: '@topos/host', message: NO_HOST },
              { name: '@topos/core', message: NO_CORE_NODE },
              { name: 'node:fs', message: NO_FS },
              { name: 'node:fs/promises', message: NO_FS },
              { name: 'fs', message: NO_FS },
              { name: '@tauri-apps/plugin-fs', message: NO_FS },
              { name: '@ant-design/x', message: '禁止 @ant-design/x；壳件只用 antd。' },
              { name: '@ant-design/x-sdk', message: '禁止 @ant-design/x-sdk。' },
            ],
            patterns: [
              { group: ['@topos/cli', '@topos/cli/*'], message: NO_CLI },
              { group: ['@topos/host', '@topos/host/*'], message: NO_HOST },
              {
                group: ['@ant-design/x', '@ant-design/x/*', '@ant-design/x-sdk'],
                message: '禁止 @ant-design/x。',
              },
              { group: ['node:fs', 'node:fs/*', 'fs', 'fs/*'], message: NO_FS },
            ],
          },
        ],
      },
    },
    {
      files: ['**/*.tsx'],
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      rules: { 'react/react-in-jsx-scope': 'off', 'react/prop-types': 'off' },
    },
    {
      files: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
      plugins: ['topos'],
      rules: {
        'topos/no-weak-test': 'error',
        'topos/no-presentation-assertion': 'error',
      },
    },
    {
      files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
  ],
};
