export const surfaceContributions = [
  {
    definition: {
      id: 'ssh-configuration',
      title: 'SSH 本机配置',
      icon: 'monitor',
    },
    entry: 'dist/surface-app/ssh-configuration.js',
    export: 'mountPluginSurface',
  },
] as const;
