import appConfig from '../packages/topos-app/vitest.config.js';

// 诊断专用的单变量对照：只改变编译输入，不写产品源码文件。
export default {
  ...appConfig,
  plugins: [
    ...appConfig.plugins,
    {
      name: 'r35-restore-subtree-key',
      enforce: 'pre' as const,
      transform(source: string, id: string) {
        if (id.endsWith('/TaskSession.tsx')) {
          return source.replace('scopeKey={', 'key={');
        }
      },
    },
  ],
};
