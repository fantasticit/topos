/**
 * `@topos/plugin-web` 的 ESLint 配置。
 *
 * 与 `@topos/plugin-image-generation` 一字不差：`extends` 共享基座（复杂度 / 行数 / 风格 11 条），
 * 再补两组测试质量门禁与禁占位内容。没有本包特有的规则。
 */
module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      // 测试质量门禁：强断言、不测表现层（与仓库其余包同标准）。
      files: ['test/**/*.test.ts', 'test/**/*.test.tsx', 'src/**/*.test.ts'],
      plugins: ['topos'],
      rules: {
        'topos/no-weak-test': 'error',
        'topos/no-presentation-assertion': 'error',
      },
    },
    {
      // 禁占位域名 / 邮箱 / 非环回 IP:端口（含注释与字符串）——生产 + 测试同标准。
      files: ['src/**/*.ts', 'src/**/*.tsx', 'test/**/*.ts', 'test/**/*.tsx'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
  ],
};
