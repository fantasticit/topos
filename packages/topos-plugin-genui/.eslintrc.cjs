module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: true, node: true, es2022: true },
  overrides: [
    {
      files: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
      plugins: ['topos'],
      rules: { 'topos/no-weak-test': 'error', 'topos/no-presentation-assertion': 'error' },
    },
    {
      files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
  ],
};
