module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { node: true, es2022: true },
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
      files: ['test/**/*.test.ts'],
      plugins: ['topos'],
      rules: { 'topos/no-weak-test': 'error', 'topos/no-presentation-assertion': 'error' },
    },
  ],
};
