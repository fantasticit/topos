export const surfaceContributions = [
  {
    definition: {
      id: 'git-review',
      title: '改动审查',
      icon: 'git-branch',
    },
    entry: 'dist/surface-app/git-review.js',
    export: 'mountPluginSurface',
  },
  {
    definition: {
      id: 'workspace-development',
      title: '开发工作台',
      icon: 'folder',
    },
    entry: 'dist/surface-app/workspace-development.js',
    export: 'mountPluginSurface',
  },
] as const;
