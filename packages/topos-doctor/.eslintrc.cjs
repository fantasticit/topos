/**
 * `@topos/doctor` 的 ESLint 配置。
 *
 * 本包额外强制一条结构性约束（`topos-observability` design D5）：
 *
 * **裸包名那一半（`src/` 除 `src/node/` 外）不得引入任何 `node:` 内置模块。**
 * 它要在 webview 里跑——那里没有 `spawn`、没有文件系统。引进去不会在本机报错
 * （测试跑在 Node 里，什么都有），只会在桌面端加载那一刻整页白掉。
 *
 * 与 `@topos/core` 的 `src/protocol/` 同一条规矩、同一套兜底：ESLint 的
 * `no-restricted-imports` 管不到动态 `import()` 与 `Buffer` 全局，故另有静态扫描
 * 兜底（`test/package/no-node-dependency.test.ts`）。
 */
const NO_NODE_MESSAGE =
  '裸包名那一半要在 webview 里跑，不得引入任何 node: 内置模块；真探测放 src/node/。';

const nodePaths = ['fs', 'fs/promises', 'path', 'os', 'child_process', 'url', 'crypto'].map(
  (name) => ({ name, message: NO_NODE_MESSAGE }),
);

module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      // D5：纯函数那一半零 Node 依赖。`src/node/` 是唯一豁免。
      files: ['src/**/*.ts'],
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
      files: ['test/**/*.test.ts', 'src/**/*.test.ts'],
      plugins: ['topos'],
      rules: {
        'topos/no-weak-test': 'error',
        'topos/no-presentation-assertion': 'error',
      },
    },
    {
      // 禁占位域名 / 邮箱 / 非环回 IP:端口（含注释与字符串）——生产 + 测试同标准。
      files: ['src/**/*.ts', 'test/**/*.ts'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
  ],
};
