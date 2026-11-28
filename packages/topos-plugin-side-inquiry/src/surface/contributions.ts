export const surfaceContributions = [
  {
    definition: {
      id: 'side-inquiry',
      title: '针对当前对话追问',
      icon: 'messages-square',
    },
    entry: 'dist/surface-app/side-inquiry.js',
    export: 'mountPluginSurface',
  },
] as const;
