/** 知识库阅读面与真实行为用例的推送映射。 */
export const WIKI_TEST_TARGETS = [
  ...['index.ts', 'model/index.ts', 'model/ports.ts', 'data/index.ts', 'data/wiki-service.ts'].map(
    (file) => [
      `packages/topos-app/src/features/wiki/${file}`,
      ['test/integration/wiki-wire.test.tsx'],
    ],
  ),
  [
    'packages/topos-app/src/features/wiki/ui/WikiPane.tsx',
    [
      'test/features/wiki/ui/wiki-pane.test.tsx',
      'test/integration/wiki-wire.test.tsx',
      'test/integration/file-delete-ui.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/wiki/ui/WikiArticle.tsx',
    ['test/features/wiki/ui/wiki-pane.test.tsx', 'test/integration/security-dates.browser.test.ts'],
  ],
  [
    'packages/topos-app/src/features/wiki/ui/WikiGraph.tsx',
    ['test/features/wiki/ui/wiki-pane.test.tsx'],
  ],
  [
    'packages/topos-app/src/app/routing/wiki-surface.ts',
    [
      'test/features/wiki/ui/wiki-pane.test.tsx',
      'test/integration/wiki-wire.test.tsx',
      'test/integration/file-delete-ui.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/app/composition/wiki-actions.ts',
    ['test/app/composition/wiki-actions.test.ts'],
  ],
  [
    'packages/topos-app/src/features/wiki/application/use-wiki.ts',
    ['test/features/wiki/application/use-wiki.test.ts', 'test/integration/wiki-wire.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/wiki/ui/wiki-pane.module.css',
    ['test/features/wiki/ui/wiki-pane.test.tsx', 'test/integration/security-dates.browser.test.ts'],
  ],
  ['packages/topos-app/gallery/wiki-preview.tsx', ['test/features/wiki/ui/wiki-pane.test.tsx']],
  ['packages/topos-app/wiki-preview.html', ['test/features/wiki/ui/wiki-pane.test.tsx']],
  [
    'packages/topos-app/src/features/library/ui/HtmlPreview.tsx',
    [
      'test/features/library/ui/html-preview.test.tsx',
      'test/integration/rich-content.browser.test.ts',
      'test/integration/wiki-wire.test.tsx',
      'test/integration/library-preview-disclosure.test.tsx',
      'test/integration/library-batch.test.tsx',
      'test/features/library/ui/library-task.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/transcript/inline-file-preview.module.css',
    [
      'test/integration/rich-content.browser.test.ts',
      'test/integration/pptx-preview.browser.test.ts',
    ],
  ],
  ...[
    'features/wiki/ui/WikiImage.tsx',
    'features/wiki/ui/wiki-media.module.css',
    'features/library/ui/LibraryPreviewBody.tsx',
    'features/library/ui/html-preview.module.css',
    'features/library/ui/use-library-selection.tsx',
    'shared/ui/ZoomableImage.tsx',
  ].map((file) => [
    `packages/topos-app/src/${file}`,
    [
      'test/integration/rich-content.browser.test.ts',
      'test/integration/wiki-wire.test.tsx',
      'test/integration/library-preview-disclosure.test.tsx',
      'test/integration/library-batch.test.tsx',
      'test/features/library/ui/library-task.test.tsx',
    ],
  ]),
];
