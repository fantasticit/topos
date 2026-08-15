/**
 * `@topos/cli` 的 ESLint 配置。
 *
 * 除仓库通用规则外，本包额外强制一条结构性约束（design D1 / D7）：
 *
 * **`src/render/` 不得引入协议或运行时模块。** 渲染层只认自己那套视图模型，
 * 协议帧到视图模型的翻译发生在 `src/view/`。没有这条约束，
 * 「换一个渲染库不影响 `src/transport/`」就只是一句愿望——真到换库那天，
 * 才会发现渲染代码里散落着对帧结构的直接依赖。
 *
 * 反向的那半条同样重要：**`src/transport/` 与 `src/view/` 不得引入 ink 与 React**。
 * 只禁一个方向的话，渲染库照样会顺着「传输层顺手 render 一下」爬进协议消费路径。
 *
 * 另一条不写成 ESLint 规则、而由测试守着的是**依赖审计**（tasks 1.2）：
 * 只允许终端渲染库，禁止应用框架与 agent 编排框架。它需要读 package.json
 * 并做前缀匹配，写成 lint 规则反而看不清，见 `test/package/dependency-audit.test.ts`。
 */
const NO_FS_MESSAGE =
  '持久化与文件系统访问必须集中在命令层与 report 层；渲染与传输层不得直接碰 node:fs。';

const fsPaths = [
  { name: 'node:fs', message: NO_FS_MESSAGE },
  { name: 'node:fs/promises', message: NO_FS_MESSAGE },
  { name: 'fs', message: NO_FS_MESSAGE },
  { name: 'fs/promises', message: NO_FS_MESSAGE },
];

const NO_RENDER_LIB_MESSAGE =
  '协议消费路径不得依赖渲染库：传输层与视图翻译层必须在没有终端的进程里也能跑（stdio 服务端、非交互模式、测试）。';

const renderLibPatterns = [
  {
    group: ['ink', 'ink/*', 'react', 'react/*', 'react-dom', 'react-dom/*'],
    message: NO_RENDER_LIB_MESSAGE,
  },
];

module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  parserOptions: { ecmaFeatures: { jsx: true } },
  settings: { react: { version: '19.2' } },
  overrides: [
    {
      // 渲染层与传输层不碰文件系统：它们的输入是帧与视图模型，不是磁盘。
      files: ['src/render/**/*.{ts,tsx}', 'src/transport/**/*.{ts,tsx}', 'src/view/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': ['error', { paths: fsPaths }],
      },
    },
    {
      // 渲染层不认识协议：帧 → 视图模型的翻译在 `src/view/` 与命令层完成。
      files: ['src/render/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: fsPaths,
            patterns: [
              {
                group: ['@topos/core', '@topos/core/*'],
                message:
                  '渲染层不得直接依赖协议与运行时：帧到视图模型的翻译属于 `src/view/` 与命令层。' +
                  '否则「换渲染库不影响 transport」这句承诺无从兑现。',
              },
            ],
          },
        ],
      },
    },
    {
      // 协议消费路径不认识渲染库（上一条的反向）。
      files: ['src/transport/**/*.{ts,tsx}', 'src/view/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': ['error', { paths: fsPaths, patterns: renderLibPatterns }],
      },
    },
    {
      // React 组件：JSX 与 Hooks 规则。
      files: ['**/*.tsx'],
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      rules: {
        // 本包用 automatic JSX runtime，无需把 React 引进作用域。
        'react/react-in-jsx-scope': 'off',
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
