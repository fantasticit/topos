/** 外部会话的公开接线与操作闭环共用这组回归；视觉夹具不启动真实宿主。 */
const EXTERNAL_UI_TESTS = [
  'test/features/conversation/model/transcript/artifact-versions.test.ts',
  'test/features/external-agent/ui/external-turn-actions.test.tsx',
  'test/features/conversation/ui/composer/recipient-directory.test.tsx',
  'test/features/conversation/model/activity/external-container.test.ts',
  'test/features/conversation/data/sessions-parse.test.ts',
  'test/features/external-agent/ui/external-feedback.test.tsx',
  'test/features/conversation/ui/composer/composer-scope.test.tsx',
  'test/features/conversation/ui/composer/composer-recipient.test.tsx',
  'test/features/conversation/ui/composer/queued-recipient.test.tsx',
  'test/features/conversation/model/transcript/external-message.test.ts',
  'test/features/external-agent/application/use-external-recipients.test.ts',
  'test/features/external-agent/application/use-external-tasks.test.ts',
  'test/features/external-agent/ui/external-agent.test.tsx',
  'test/features/external-agent/ui/external-controls.test.tsx',
  'test/integration/external-engine-workflow.test.tsx',
  'test/package/module-boundaries.test.ts',
  'test/integration/overlay-wrappers.test.ts',
  'test/shared/theme/tone-tokens-defined.test.ts',
];
const EXTERNAL_UI_FILES = [
  'src/features/external-agent/ui/ExternalTurnActions.tsx',
  'src/features/external-agent/ui/ExternalTurnInfo.tsx',
  'src/features/conversation/data/sessions-parse.ts',
  'src/features/conversation/model/session.ts',
  'src/platform/host/contracts/artifact-listings.ts',
  'src/features/library/data/library-parse.ts',
  'gallery/external-mentions-preview.html',
  'gallery/external-mentions-preview.tsx',
  'gallery/external-mentions-preview.css',
  'src/features/conversation/ui/composer/RecipientDirectory.tsx',
  'src/features/conversation/ui/composer/RecipientOptions.tsx',
  'src/features/conversation/ui/composer/editor-recipient.ts',
  'src/features/conversation/ui/composer/recipient-directory.module.css',
  'src/features/conversation/model/transcript/transcript-external-message.ts',
  'src/features/external-agent/application/use-external-recipients.ts',
  'src/shared/lib/recipient.ts',
  'gallery/external-agent-preview.html',
  'gallery/external-agent-preview.tsx',
  'vite.external-preview.config.ts',
  'src/app/composition/use-external-workflow.tsx',
  'src/features/external-agent/application/use-external-tasks.ts',
  'src/features/external-agent/data/port.ts',
  'src/features/external-agent/index.ts',
  'src/features/external-agent/model/types.ts',
  'src/features/external-agent/model/provider-icons.ts',
  'src/features/external-agent/ui/ExternalAgentCenter.tsx',
  'src/features/external-agent/ui/ExternalComposer.tsx',
  'src/features/external-agent/ui/ExternalTaskDetails.tsx',
  'src/features/external-agent/ui/ExternalTasks.tsx',
  'src/features/external-agent/ui/NewEngineSession.tsx',
  'src/features/external-agent/ui/external-agent.module.css',
];

const RECIPIENT_WIRING_FILES = new Set(
  [
    'src/app/composition/AppWorkspace.tsx',
    'src/app/composition/app-flows.ts',
    'src/app/composition/live-state.ts',
    'src/features/conversation/application/queue/use-session-queue.ts',
    'src/features/conversation/data/session-commands.ts',
    'src/features/conversation/ui/composer/AppComposer.tsx',
    'src/features/conversation/ui/composer/ComposerDock.tsx',
    'src/features/conversation/ui/composer/ComposerEditor.tsx',
    'src/features/conversation/ui/composer/ComposerFooter.tsx',
    'src/features/conversation/ui/transcript/AppTranscript.tsx',
    'src/features/conversation/model/transcript/transcript-foreign.ts',
    'src/features/conversation/model/transcript/transcript-model.ts',
    'src/features/conversation/model/transcript/transcript-types.ts',
    'src/features/workspaces/ui/FilePicker.tsx',
    'src/shared/lib/mention.ts',
    'src/shared/lib/slash.ts',
    'src/shared/ui/MentionChip.tsx',
    'src/shared/ui/picker.module.css',
    'src/platform/host/contracts/queued-item.ts',
  ].map((file) => `packages/topos-app/${file}`),
);

/** 给原有输入/转录接线补充同一组回归，保留其既有测试映射。 */
export function withExternalAgentCoverage(entries) {
  return entries.map(([file, tests]) => [
    file,
    RECIPIENT_WIRING_FILES.has(file) ? [...new Set([...tests, ...EXTERNAL_UI_TESTS])] : tests,
  ]);
}
export const EXTERNAL_AGENT_TEST_TARGETS = [
  [
    'packages/topos-app/src/features/conversation/ui/composer/RecipientFolderPicker.tsx',
    ['test/features/conversation/ui/composer/recipient-directory.test.tsx'],
  ],
  ...[
    'external-directories',
    'external-agent-rpc',
    'external-conversation',
    'external-conversation-input',
  ].map((name) => [
    `packages/topos-host/src/${name}.ts`,
    ['test/external-entry.test.ts', 'test/external-conversation.test.ts'],
  ]),
  [
    'packages/topos-plugin-external-agent/src/node/workspace.ts',
    [
      'test/node/unborn-workspace.test.ts',
      'test/node/workspace.test.ts',
      'test/node/execution-lock.test.ts',
    ],
  ],
  [
    'packages/topos-app/src/shared/ui/layout.module.css',
    [
      'test/integration/library-preview-overflow.test.ts',
      'test/integration/library-preview-disclosure.test.tsx',
      'test/features/external-agent/ui/external-feedback.test.tsx',
    ],
  ],
  ...EXTERNAL_UI_FILES.map((file) => [`packages/topos-app/${file}`, EXTERNAL_UI_TESTS]),
  ['tools/external-agent-test-targets.mjs', ['affected-tests.test.ts']],
];
