module.exports = {
  root: true,
  extends: ['../.eslintrc.base.cjs'],
  env: { node: true, es2022: true },
  // tools 为脚本/CLI，整体允许 console
  rules: { 'no-console': 'off' },
};
