/**
 * `@topos/plugin-app-theme` 的 ESLint 配置。
 *
 * 与 `@topos/plugin-image-understanding` 一字不差：`extends` 共享基座（复杂度 / 行数 / 风格 11 条），
 * 再补两组测试质量门禁与禁占位内容。**没有本包特有的规则**——主题插件跑在宿主进程里，
 * 与 core 同一套约束，多写一条只会让两处慢慢分叉。
 *
 * 特别是**不要**为「这个包要写盘」开任何口子：写盘的落点由组合根交进来的 `home`
 * 决定，而它落在哪一层由 `assertRuntimeWriteAccess` 判（理由写在 `src/store.ts` 上）。
 */
module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      files: ['src/surface/**/*.{ts,tsx}'],
      env: { browser: true },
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
