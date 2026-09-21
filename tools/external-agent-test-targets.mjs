/** 外部会话的公开接线与操作闭环共用这组回归；视觉夹具不启动真实宿主。 */
const EXTERNAL_UI_TESTS = [
  'test/features/conversation/model/transcript/artifact-versions.test.ts',
  'test/features/external-agent/ui/external-turn-actions.test.tsx',
  'test/features/conversation/model/activity/external-container.test.ts',
  'test/features/conversation/data/sessions-parse.test.ts',
  'test/features/external-agent/ui/external-feedback.test.tsx',
  'test/features/conversation/ui/composer/composer-scope.test.tsx',
  'test/features/conversation/ui/composer/composer-recipient.test.tsx',
  'test/features/conversation/ui/composer/queued-recipient.test.tsx',
  'test/features/conversation/model/transcript/external-message.test.ts',
  'test/features/external-agent/application/use-external-recipients.test.ts',
  'test/features/external-agent/model/availability.test.ts',
  'test/features/external-agent/application/use-external-tasks.test.ts',
  'test/features/external-agent/ui/external-agent.test.tsx',
  'test/features/external-agent/ui/external-controls.test.tsx',
  'test/features/external-agent/ui/execution-log-timeline.test.tsx',
  'test/features/external-agent/model/execution-log.test.ts',
  'test/features/external-agent/model/execution-log-observation.test.ts',
  'test/features/external-agent/model/antigravity-tool.test.ts',
  'test/features/external-agent/ui/delivered-input-view.test.tsx',
  'test/features/external-agent/model/delivered-input.test.ts',
  'test/integration/external-engine-workflow.test.tsx',
  'test/app/composition/new-task-wire.test.tsx',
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
  'src/features/external-agent/model/availability.ts',
  // 从前叫 `features/external-agent/model/provider-icons.ts`，搬到了共享层。
  // **它仍在 topos-app 内**（`packages/topos-app/src/shared/ui/`），本表映射得了——
  // 这一项一度被误删，理由写的是"跨了包"，而那句话是错的：`ls` 一下就知道。
  // 未映射的文件在 `affected-tests.mjs` 里的处置是**选零条用例**且不作声，
  // 而这个文件被收件人菜单、转录与外部 Agent 中心三处 import。
  'src/shared/ui/provider-brand-icons.ts',
  'src/features/external-agent/ui/ExternalAgentCenter.tsx',
  'src/features/external-agent/ui/ExternalComposer.tsx',
  'src/features/external-agent/ui/ExecutionLogTimeline.tsx',
  'src/features/external-agent/ui/ExecutionStepCard.tsx',
  'src/features/external-agent/ui/execution-log.module.css',
  'src/features/external-agent/model/execution-log.ts',
  'src/features/external-agent/model/execution-log-observation.ts',
  'src/features/external-agent/model/antigravity-tool.ts',
  'src/features/external-agent/ui/ExecutionLogSummary.tsx',
  'src/features/external-agent/ui/ExternalDeliveredInput.tsx',
  'src/features/external-agent/ui/delivered-input.module.css',
  'src/features/external-agent/model/delivered-input.ts',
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
