/** 请求交互新增组件及实际浏览器验收入口。既有调用者仍保留原来的完整覆盖登记。 */
export const REQUEST_UI_TEST_TARGETS = [
  [
    'packages/topos-app/src/features/conversation/ui/requests/RequestInteractionProvider.tsx',
    [
      'test/features/conversation/ui/requests/inline-request.test.tsx',
      'test/integration/app.live.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/requests/RequestPrompt.tsx',
    [
      'test/features/conversation/ui/requests/choice-submit.test.tsx',
      'test/features/conversation/ui/request-card.test.tsx',
      'test/integration/request-ui.browser.test.ts',
    ],
  ],
  [
    'packages/topos-app/test/request-ui-preview.tsx',
    ['test/integration/request-ui.browser.test.ts'],
  ],
  [
    'packages/topos-app/test/request-ui-preview.html',
    ['test/integration/request-ui.browser.test.ts'],
  ],
  [
    'packages/topos-core/src/security/ask.ts',
    ['test/security/ask.test.ts', 'test/security/ask-multiple.test.ts'],
  ],
];
