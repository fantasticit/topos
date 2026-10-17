/**
 * @topos/core 的 ESLint 配置。
 *
 * 除仓库通用规则外，本包额外强制两条结构性约束（design.md D1 / D4）：
 *   1. `src/` 下禁止 import `node:fs`，**只有两个目录豁免**，且职责不同：
 *      - `src/store/local/` —— 持久化（store 接缝的本地实现）；
 *      - `src/node/`        —— Node 内置能力的适配层（realpath / readlink 等，
 *        属于路径解析而非持久化；混进 store/local/ 会让「store 是唯一碰盘的地方」
 *        变成谎话，还会逼 scope 反向依赖 store）。
 *      其余任何位置直接写盘一律禁止。
 *   2. `src/protocol/` 零运行时依赖 —— 不得 import 任何 `node:` 内置模块，
 *      以便浏览器直接引入协议子模块。
 *
 * 注意：ESLint 的 no-restricted-imports 管不到动态 import / require 与 Buffer 全局，
 * 故另有静态扫描测试兜底：test/protocol/no-node-dependency.test.ts（协议零依赖）
 * 与 test/store/persistence-boundary.test.ts（豁免目录只有这两个）。
 */
const { TESTING_SURFACE_PATH } = require('../../eslint.restricted-paths.cjs');

const NO_FS_MESSAGE =
  '持久化必须经 store 接缝（ctx.store）；直接使用 node:fs 只允许出现在 src/store/local/ 与 src/node/。';
const NO_NODE_MESSAGE = 'src/protocol/ 必须零运行时依赖，不得引入任何 node: 内置模块。';

const fsPaths = [
  { name: 'node:fs', message: NO_FS_MESSAGE },
  { name: 'node:fs/promises', message: NO_FS_MESSAGE },
  { name: 'fs', message: NO_FS_MESSAGE },
  { name: 'fs/promises', message: NO_FS_MESSAGE },
];

module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      // D4：仅 store 的本地实现与 node 适配层可以碰真实文件系统。
      files: ['src/**/*.ts'],
      excludedFiles: ['src/store/local/**', 'src/node/**', 'src/testing/**'],
      rules: {
        'no-restricted-imports': ['error', { paths: [...fsPaths, TESTING_SURFACE_PATH] }],
      },
    },
    {
      // 上一块把这几个目录排除在外，规则会被整块替换，所以「产线不得引 testing 面」在这里单独再钉一次。
      // `src/testing/` 本身是测试夹具（要建临时目录、写盘），与 store/local、node 同属可碰文件系统的一侧。
      files: ['src/store/local/**/*.ts', 'src/node/**/*.ts', 'src/testing/**/*.ts'],
      rules: { 'no-restricted-imports': ['error', { paths: [TESTING_SURFACE_PATH] }] },
    },
    {
      // D1：协议层零依赖，连 node:path 这类"无害"内置也一并禁掉。
      files: ['src/protocol/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              ...fsPaths.map((entry) => ({ ...entry, message: NO_NODE_MESSAGE })),
              TESTING_SURFACE_PATH,
            ],
            patterns: [{ group: ['node:*'], message: NO_NODE_MESSAGE }],
          },
        ],
      },
    },
    {
      // 测试质量门禁：强断言、不测表现层。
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
