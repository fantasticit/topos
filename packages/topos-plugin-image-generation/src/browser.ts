export const SURFACES = [
  {
    id: 'image-editor',
    title: '参考图编辑',
    icon: 'image-square',
    slot: 'conversation-tab',
    layout: 'panel',
    entry: 'dist/surface-app/embedded.js',
    execution: 'embedded',
    lifecycle: 'runtime',
  },
] as const;
