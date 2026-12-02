module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { node: true, browser: true, es2022: true },
  overrides: [
    {
      files: ['**/*.css'],
      parser: require.resolve('eslint-plugin-topos/css-parser.cjs'),
      plugins: ['topos'],
      rules: { 'topos/no-raw-theme-token': 'error' },
    },
  ],
};
