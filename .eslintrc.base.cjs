/**
 * NSlide 共享 ESLint 基础配置（唯一来源）。
 * 各包的 .eslintrc.cjs 通过 extends 引用本文件，只在本地补充
 * parser/env/插件等包级差异，禁止再各自复制规则。
 *
 * 规则依据：control/rules/coding-standards.md（命名、圈复杂度、单函数行数、代码风格）。
 */
const { styleRules, quoteRule, consoleOff } = require('./eslint.style-rules.cjs');
const { TESTING_SURFACE_PATH } = require('./eslint.restricted-paths.cjs');

module.exports = {
  parser: '@typescript-eslint/parser',
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  env: { es2022: true },
  rules: {
    // 复杂度 / 单函数行数 / 单文件行数（coding-standards §1.5）
    complexity: ['error', { max: 20 }],
    'max-lines-per-function': ['error', { max: 100, skipBlankLines: true, skipComments: true }],
    // 单文件行数上限：避免 god file。只算代码行（跳过空行/注释）。超阈存量文件在下方
    // overrides 里按 ratchet 豁免，随重构逐步移除；新文件与增长一律卡死在 500 行。
    'max-lines': ['error', { max: 500, skipBlankLines: true, skipComments: true }],
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    '@typescript-eslint/no-explicit-any': 'warn',
    // 代码风格 11 条
    ...styleRules,
    ...quoteRule,
  },
  overrides: [
    {
      // 模型可见文本（`description:` / `toolFailure(` 回执）里禁止内部词。
      // 只扫各包 `src/`：测试里的夹具与注释不进模型请求。词表住在
      // tools/eslint-plugin-topos/internal-jargon-patterns.cjs（与装配矩阵用例共用）。
      // 与 `topos/no-placeholder-domain` 同一档：error；各包 lint 脚本本就 --max-warnings=0。
      files: ['src/**/*.ts', 'src/**/*.tsx'],
      plugins: ['topos'],
      rules: { 'topos/no-internal-jargon-in-model-text': 'error' },
    },
    {
      // 产线不得引用 `@topos/core/testing`（仓内测试夹具，见 openspec/changes/topos-core-testing-surface）。
      // 只管 `src/`，`test/` 不在 files 里。**局限**：ESLint 同一条规则的后一块 override 会整块替换
      // 前一块，自带 `no-restricted-imports` 的包（core / cli / doctor / app / ui / memory）要在自己的
      // 块里把 `TESTING_SURFACE_PATH` 并进去；兜底是 plugin-acceptance 的跨包扫描，那一道不吃配置。
      files: ['src/**/*.ts', 'src/**/*.tsx'],
      rules: { 'no-restricted-imports': ['error', { paths: [TESTING_SURFACE_PATH] }] },
    },
    {
      // React 组件：圈复杂度放宽到 30，单函数行数不限（JSX 模板）。
      // 注意：单文件 max-lines 仍作用于 .tsx —— 巨型组件正是要防的对象。
      files: ['**/*.tsx'],
      rules: {
        complexity: ['error', { max: 30 }],
        'max-lines-per-function': 'off',
      },
    },
    {
      // 测试：长用例常见，关闭行数限制；允许 console
      files: [
        '**/*.test.ts',
        '**/*.test.tsx',
        '**/*.spec.ts',
        '**/*.test.js',
        '**/*.test.mjs',
        '**/test/**',
      ],
      rules: {
        'max-lines-per-function': 'off',
        'max-lines': 'off',
        ...consoleOff,
      },
    },
    {
      // 脚本 / CLI / 工具：允许 console
      files: ['**/tools/**', '**/scripts/**', '**/*.cli.ts', '**/*.config.ts', '**/*.config.cjs'],
      rules: consoleOff,
    },
    {
      // 构建期配置文件（stryker / vitest 等）：允许 @ts- 指令。环境工具会自动给这些 .mjs/.ts
      // 配置注入 @ts-nocheck（压制对 @stryker-mutator/api 等类型的检查），它们是非业务的构建配置，
      // 放宽 ban-ts-comment，避免「工具注入 vs 规则禁止」的死循环。
      files: ['**/stryker.conf.mjs', '**/vitest*.config.ts', '**/*.config.mjs'],
      rules: { '@typescript-eslint/ban-ts-comment': 'off' },
    },
    {
      // CommonJS 配置文件（.eslintrc.cjs / *.config.cjs）：需要 node 全局，
      // 且本就用 require / module.exports，关闭对应的 ESM-only 规则。
      files: ['.eslintrc.cjs', '**/.eslintrc.cjs', '**/*.cjs'],
      env: { node: true },
      parserOptions: { sourceType: 'script' },
      rules: {
        '@typescript-eslint/no-require-imports': 'off',
        '@typescript-eslint/no-var-requires': 'off',
      },
    },
  ],
  ignorePatterns: [
    'dist',
    'node_modules',
    'build',
    'coverage',
    'skills/ppt-master/scripts/confirm_ui/',
  ],
};
