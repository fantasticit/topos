/** 分块读取、App 接线与动作装配共同覆盖浏览器附件上传。 */
const appSource = 'packages/topos-app/src/';
const conversation = 'features/conversation/';
const upload = [
  'test/integration/composer-attach.test.tsx',
  'test/integration/composer-attach-wire.test.tsx',
  'test/integration/composer-upload-height.browser.test.ts',
];
const replay = [
  'test/features/conversation/ui/transcript/user-message-format.test.tsx',
  'test/integration/rich-content.browser.test.ts',
  'test/integration/replay-entries.browser.test.ts',
];
const recall = [
  'test/features/conversation/ui/composer/composer-input-history.test.tsx',
  'test/features/conversation/ui/composer/composer-input-history-edges.test.tsx',
  'test/integration/composer-input-history-wire.test.tsx',
];
const workspacePreview = [
  'test/app/composition/use-workspace-file-column.test.tsx',
  'test/features/workspaces/data/workspace-browser-commands.test.ts',
  'test/integration/workspace-file-links.browser.test.ts',
];
const conversationWire = [
  ...upload,
  ...replay,
  ...recall,
  'test/integration/app.behavior.test.tsx',
  'test/integration/app.live.test.tsx',
  'test/integration/conversation-content-alignment.browser.test.ts',
];

export const UPLOAD_TEST_TARGETS = [
  ['tools/affected-test-targets-upload.mjs', ['affected-tests.test.ts']],
  ...[
    [
      'app/composition/AppWorkspace.tsx',
      [
        ...conversationWire,
        ...workspacePreview,
        'test/integration/workspace-switch.test.ts',
        'test/integration/plugin-route.test.tsx',
      ],
    ],
    [
      'app/composition/ConversationWorkspace.tsx',
      [...conversationWire, 'test/integration/request-ui.browser.test.ts'],
    ],
    ['app/composition/use-workspace-file-column.ts', workspacePreview],
    ['app/composition/workspace-attachment-preview.ts', [...workspacePreview, ...replay]],
    [`${conversation}index.ts`, conversationWire],
    [`${conversation}model/attachments/attachment-text.ts`, [...upload, ...replay, ...recall]],
    [`${conversation}ui/attachments/AttachmentCards.tsx`, [...upload, ...replay]],
    [`${conversation}ui/attachments/attachment-cards.module.css`, [...upload, ...replay]],
    [`${conversation}ui/attachments/attachment-preview.ts`, [...workspacePreview, ...replay]],
    [
      `${conversation}ui/composer/ComposerEditor.tsx`,
      [
        ...recall,
        'test/features/conversation/ui/composer/composer-editor.test.tsx',
        'test/features/conversation/ui/composer/composer-editor-rerender.test.tsx',
        'test/features/conversation/ui/composer-paste.test.tsx',
        'test/integration/composer-keys.test.tsx',
        'test/integration/composer-mention.test.tsx',
      ],
    ],
    [`${conversation}ui/composer/composer-history.ts`, recall],
    [`${conversation}ui/transcript/UserMessage.tsx`, replay],
  ].map(([file, tests]) => [`${appSource}${file}`, tests]),
  [
    'packages/topos-app/src/features/conversation/data/composer/upload-commands.ts',
    [
      'test/features/conversation/data/composer/upload-commands.test.ts',
      'test/integration/composer-attach-wire.test.tsx',
      'test/integration/host-actions.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/composer/ComposerAttach.tsx',
    [
      'test/integration/composer-attach.test.tsx',
      'test/integration/composer-attach-wire.test.tsx',
      'test/integration/composer-upload-height.browser.test.ts',
    ],
  ],
];
