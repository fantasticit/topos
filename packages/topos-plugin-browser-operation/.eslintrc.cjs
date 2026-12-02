/**
 * `@topos/plugin-image-generation` 的 ESLint 配置。
 *
 * 与 `@topos/plugin-memory` 一字不差：`extends` 共享基座（复杂度 / 行数 / 风格 11 条），
 * 再补两组测试质量门禁与禁占位内容。**没有本包特有的规则**——本插件跑在宿主
 * 进程里，与 core 同一套约束，多写一条只会让两处慢慢分叉。
 *
 * 特别是**不要**为「这个包要发 HTTP」开任何口子：本包 `src/` 里一个 `fetch` 都没有，
 * 出网住在组合根交进来的 `ImageGenerationPort` 后面（理由写在 `src/types.ts` 上）。
 */
module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      files: ['src/surface/**/*.{ts,tsx}', 'test/surface/**/*.tsx'],
      env: { browser: true },
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      settings: { react: { version: '19.2' } },
      rules: { 'react/react-in-jsx-scope': 'off', 'react/prop-types': 'off' },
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
