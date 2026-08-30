module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: { project: './tsconfig.json', tsconfigRootDir: __dirname, sourceType: 'module' },
  plugins: ['@typescript-eslint', 'topos'],
  extends: [
    '../../.eslintrc.base.cjs',
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
  ],
  env: { browser: true, node: true, es2022: true },
  rules: {
    '@typescript-eslint/consistent-type-imports': 'error',
    'topos/no-weak-test': 'error',
    'topos/no-presentation-assertion': 'error',
    'topos/no-placeholder-domain': 'error',
  },
  ignorePatterns: ['dist'],
  overrides: [{ files: ['.eslintrc.cjs'], parserOptions: { project: null } }],
};
