export const surfaceContributions = [
  {
    definition: {
      id: 'mail-draft',
      title: '邮件草稿',
      icon: 'mail',
    },
    entry: 'dist/surface-app/mail-draft.js',
    export: 'mountPluginSurface',
  },
] as const;
