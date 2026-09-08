module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: true },
  rules: {
    'no-restricted-imports': [
      'error',
      { patterns: ['@topos/app*', '@topos/host*', '@topos/cli*', 'node:*'] },
    ],
  },
};
