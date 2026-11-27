export const surfaceContributions = [
  {
    definition: {
      id: 'terminal-workspace',
      title: '工作区命令终端',
      icon: 'terminal-square',
    },
    entry: 'dist/surface-app/terminal-workspace.js',
    export: 'mountPluginSurface',
  },
  {
    definition: {
      id: 'developer-settings',
      title: '开发偏好',
      icon: 'code',
    },
    entry: 'dist/surface-app/developer-settings.js',
    export: 'mountPluginSurface',
  },
] as const;
