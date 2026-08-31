/**
 * `@topos/plugin-workflow` 的 ESLint 配置。
 *
 * 与 `@topos/doctor` 同一条结构性约束：**裸包名那一半（`src/` 除 `src/node/` 外）
 * 不得引入任何 `node:` 内置模块。** 流程的解析、实例化与诊断是纯函数，
 * 真正读盘的只有 `src/node/source.ts` 一份。引进去不会在本机报错（测试跑在 Node 里），
 * 只会在把这半边放进 webview 或别的运行时那一刻炸开。
 */
const NO_NODE_MESSAGE = '纯函数那一半不得引入 node: 内置模块；读盘、拼路径一律放 src/node/。';

const nodePaths = ['fs', 'fs/promises', 'path', 'os', 'child_process', 'url', 'crypto'].map(
  (name) => ({ name, message: NO_NODE_MESSAGE }),
);

module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      files: ['src/ui/**/*.{ts,tsx}', 'test/ui/**/*.{ts,tsx}'],
      env: { browser: true },
      parserOptions: { ecmaFeatures: { jsx: true } },
      settings: { react: { version: '19.2' } },
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      rules: { 'react/react-in-jsx-scope': 'off', 'react/prop-types': 'off' },
    },

    {
      files: ['src/**/*.{ts,tsx}'],
      excludedFiles: ['src/node/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: nodePaths,
            patterns: [{ group: ['node:*'], message: NO_NODE_MESSAGE }],
          },
        ],
      },
    },
    {
      // 测试质量门禁：强断言、不测表现层（与仓库其余包同标准）。
      files: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
      plugins: ['topos'],
      rules: {
        'topos/no-weak-test': 'error',
        'topos/no-presentation-assertion': 'error',
      },
    },
    {
      // 禁占位域名 / 邮箱 / 非环回 IP:端口（含注释与字符串）——生产 + 测试同标准。
      files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
  ],
};
