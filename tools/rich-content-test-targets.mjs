/** 富内容、资料库预览与缩放组件的真实浏览器回归登记。 */
export const RICH_CONTENT_TEST_TARGETS = [
  [
    'packages/topos-app/src/features/file-preview/ui/HtmlPreview.tsx',
    [
      'test/features/file-preview/ui/html-preview.test.tsx',
      'test/integration/rich-content.browser.test.ts',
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
    'features/file-preview/ui/FilePreviewBody.tsx',
    'features/file-preview/ui/html-preview.module.css',
    'features/library/ui/use-library-selection.tsx',
    'shared/ui/ZoomableImage.tsx',
  ].map((file) => [
    `packages/topos-app/src/${file}`,
    [
      'test/integration/rich-content.browser.test.ts',
      'test/integration/library-preview-disclosure.test.tsx',
      'test/integration/library-batch.test.tsx',
      'test/features/library/ui/library-task.test.tsx',
    ],
  ]),
];
