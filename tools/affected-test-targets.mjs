/** 已登记的测试目标。核心 Vitest 与 BDD 的范围由核心模块清单负责。 */
export const TARGETED_TEST_ENTRIES = [
  [
    'packages/topos-app/src/features/models/ui/ModelCenter.tsx',
    ['test/integration/model-add-flow.test.tsx'],
  ],
  [
    'packages/topos-app/src/app/composition/app-flows.ts',
    ['test/integration/model-action-refresh.test.ts'],
  ],
  [
    'packages/topos-app/src/features/models/ui/model-add-dialog.tsx',
    ['test/integration/model-add-flow.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/models/ui/model-pick-step.tsx',
    ['test/integration/model-add-flow.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/models/ui/use-local-providers.ts',
    ['test/integration/model-add-flow.test.tsx'],
  ],
  [
    'packages/topos-app/src/platform/host/contracts/model-listings.ts',
    ['test/integration/model-add-flow.test.tsx'],
  ],
  ['packages/topos-app/package.json', ['test/package/']],
  ['packages/topos-plugin-acceptance/package.json', ['test/package/']],
  ['packages/topos-plugin-app-theme/package.json', ['test/package/standalone-surface.test.ts']],
  ['packages/topos-plugin-artifact/package.json', ['test/artifact-wire.test.ts']],
  ['packages/topos-plugin-automation/package.json', ['test/node/tools-wire.test.ts']],
  ['packages/topos-plugin-skill/package.json', ['test/builtin-skills.test.ts']],
  ['packages/topos-plugin-team/package.json', ['test/package-manifest.test.ts']],
  ['packages/topos-plugin-trajectory/package.json', ['test/package/standalone-surface.test.ts']],
  [
    'packages/topos-host/src/plugin-platform-context.ts',
    ['test/plugin-platform-native-access.test.ts'],
  ],
  [
    'packages/topos-host/src/plugin-model-status.ts',
    ['test/plugin-platform-native-access.test.ts'],
  ],
  ['packages/topos-plugin-node-api/src/index.ts', ['test/model-binding-access.test.ts']],
  [
    'packages/topos-plugin-node-api/src/model-binding-access.ts',
    ['test/model-binding-access.test.ts'],
  ],
  [
    'packages/topos-core/src/security/ask.ts',
    ['test/security/ask.test.ts', 'test/security/ask-multiple.test.ts'],
  ],
  [
    'packages/topos-app/src/features/conversation/data/sessions-parse.ts',
    ['test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-app/src/features/conversation/model/session.ts',
    ['test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/composer/editor-recipient.ts',
    ['test/package/module-boundaries.test.ts'],
  ],
  ['packages/topos-app/src/shared/lib/recipient.ts', ['test/package/module-boundaries.test.ts']],
  [
    'packages/topos-app/vite.external-preview.config.ts',
    ['test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-host/src/control.ts',
    [
      'test/control-rpc.test.ts',
      'test/session-empty.test.ts',
      'test/control-desktop-rpc.test.ts',
      'test/sandbox-full-access.test.ts',
      'test/sandbox-default-guard.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/store/local/event-stream-index.ts',
    [
      'test/store/event-store-incremental.test.ts',
      'test/store/event-store.test.ts',
      'test/store/crash-recovery.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/store/local/event-store.ts',
    [
      'test/store/event-store-incremental.test.ts',
      'test/store/event-store.test.ts',
      'test/store/crash-recovery.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/store/local/segment-file.ts',
    ['test/store/event-store-incremental.test.ts', 'test/store/crash-recovery.test.ts'],
  ],
  [
    'packages/topos-core/src/session/approval.ts',
    ['test/session/approval-incremental.test.ts', 'test/session/approval-events.test.ts'],
  ],
  [
    'packages/topos-core/src/security/approval.ts',
    [
      'test/security/approval.test.ts',
      'test/security/approval-policy-gate.test.ts',
      'test/security/approval-concurrent.test.ts',
      'test/security/approval-queue-lifecycle.test.ts',
    ],
  ],
  [
    'packages/topos-host/src/host-approval-policy.ts',
    [
      'test/approval-incremental.test.ts',
      'test/host-approval-policy.test.ts',
      'test/approval-publication.test.ts',
    ],
  ],
  [
    'packages/topos-cli/src/commands/cli-security.ts',
    [
      'test/commands/approval-incremental.test.ts',
      'test/commands/cli-security.test.ts',
      'test/commands/approval-publication.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/loop/pipeline.ts',
    [
      'test/loop/pipeline.test.ts',
      'test/loop/pipeline-file-policy.test.ts',
      'test/loop/pipeline-command-pattern.test.ts',
      'test/loop/pipeline-search-deny.test.ts',
      'test/loop/pipeline-approval-errors.test.ts',
      'test/loop/pipeline-tool-grant.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/tools/security.ts',
    [
      'test/loop/pipeline-file-policy.test.ts',
      'test/loop/pipeline-command-pattern.test.ts',
      'test/loop/pipeline-search-deny.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/security/command-pattern.ts',
    [
      'test/security/command-pattern.test.ts',
      'test/security/command-pattern-broad.test.ts',
      'test/security/command-pattern-policy.test.ts',
      'test/security/approval-policy-gate.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/security/approval-policy.ts',
    [
      'test/security/approval-policy.test.ts',
      'test/security/approval-full-access.test.ts',
      'test/loop/pipeline-approval-reuse.test.ts',
      'test/security/search-deny-policy.test.ts',
      'test/security/command-pattern-policy.test.ts',
      'test/loop/pipeline-search-deny.test.ts',
      'test/loop/pipeline-tool-grant.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/security/approval-policy-gate.ts',
    [
      'test/security/approval-policy-gate.test.ts',
      'test/security/command-pattern-policy.test.ts',
      'test/loop/pipeline-search-deny.test.ts',
      'test/loop/pipeline-tool-grant.test.ts',
    ],
  ],
  ['packages/topos-core/src/security/approval-store.ts', ['test/security/approval-store.test.ts']],
  [
    'packages/topos-core/src/security/approval-audit.ts',
    [
      'test/security/security-audit.test.ts',
      'test/security/approval-policy-gate.test.ts',
      'test/security/approval-audit.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/security/approval-authorization.ts',
    [
      'test/security/approval.test.ts',
      'test/security/approval-concurrent.test.ts',
      'test/security/approval-queue-lifecycle.test.ts',
      'test/security/approval-policy-gate.test.ts',
      'test/security/approval-publication.test.ts',
    ],
  ],
  [
    'packages/topos-core/src/security/approval-verdict.ts',
    ['test/security/approval.test.ts', 'test/security/approval-policy-gate.test.ts'],
  ],
  [
    'packages/topos-cli/src/view/requests.ts',
    ['test/view/requests.test.ts', 'test/view/request-candidate-compat.test.ts'],
  ],
  ['packages/topos-host/src/permission-frame.ts', ['test/permission-frame.test.ts']],
  ['packages/topos-host/src/security-export.ts', ['test/security-export.test.ts']],
  [
    'packages/topos-host/src/security-rpc.ts',
    ['test/security-rpc.test.ts', 'test/security-export.test.ts'],
  ],
  [
    'packages/topos-app/src/features/security/application/use-security-operation.ts',
    ['test/features/security/ui/security-center.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/security/model/security-center-view.ts',
    ['test/features/security/ui/security-center.test.tsx'],
  ],
  [
    'packages/topos-core/src/session/replay.ts',
    ['test/session/replay.test.ts', 'test/session/approval-replay.test.ts'],
  ],
  [
    'packages/topos-app/src/features/security/ui/SecurityRulesPane.tsx',
    ['test/features/security/ui/security-center.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/security/ui/SecurityAuditList.tsx',
    ['test/features/security/ui/security-center.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/security/ui/SecurityAuditPane.tsx',
    ['test/features/security/ui/security-center.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/security/ui/SecurityAdvancedPane.tsx',
    ['test/features/security/ui/security-center.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/security/data/security-commands.ts',
    [
      'test/features/security/data/security-commands.test.ts',
      'test/integration/use-security.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/security/ui/SecurityCenter.tsx',
    [
      'test/features/security/ui/security-center.test.tsx',
      'test/integration/use-security.test.tsx',
    ],
  ],
  [
    'packages/topos-app/src/features/security/ui/SecurityOverviewPane.tsx',
    ['test/features/security/ui/security-center.test.tsx'],
  ],
  ['packages/topos-host/src/session-empty.ts', ['test/session-empty.test.ts']],
  ['tools/browser-test-plan.mjs', ['affected-tests.test.ts']],
  ['tools/affected-push-git.mjs', ['affected-tests.test.ts']],
  ['tools/affected-test-scope.mjs', ['affected-tests.test.ts']],
  ['tools/affected-test-targets.mjs', ['affected-tests.test.ts']],
  ['tools/affected-tests.d.mts', ['affected-tests.test.ts']],
  ['tools/affected-tests.mjs', ['affected-tests.test.ts']],
  ['tools/native-windows-test-plan.mjs', ['affected-tests.test.ts']],
  ['tools/push-test-batches.mjs', ['affected-tests.test.ts']],
  ['tools/pre-push.mjs', ['affected-tests.test.ts', 'push-basic-checks.test.ts']],
  ['tools/push-basic-checks.mjs', ['push-basic-checks.test.ts']],
  ['tools/push-basic-checks.d.mts', ['push-basic-checks.test.ts']],
  ['tools/push-basic-checks.test.ts', ['push-basic-checks.test.ts']],
  ['tools/affected-tests.test.ts', ['affected-tests.test.ts']],
  ['tools/guard-push-review.mjs', ['guard-push-review.test.ts']],
  ['tools/guard-push-review.test.ts', ['guard-push-review.test.ts']],
  ['tools/project-skills.d.mts', ['project-skills.test.ts']],
  ['tools/project-skills.mjs', ['project-skills.test.ts']],
  ['tools/project-skills.test.ts', ['project-skills.test.ts']],
  [
    'packages/topos-app/src/app/composition/live-state.ts',
    ['test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-app/src/app/composition/AppWorkspace.tsx',
    ['test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/composer/ComposerEditor.tsx',
    ['test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-app/src/app/composition/host-commands.ts',
    ['test/integration/session-queue-wire.test.tsx'],
  ],
  [
    'packages/topos-app/src/features/workspaces/ui/FilePicker.tsx',
    ['test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/composer/AppComposer.tsx',
    ['test/integration/session-queue-wire.test.tsx', 'test/package/module-boundaries.test.ts'],
  ],
  [
    'packages/topos-app/src/features/conversation/ui/requests/RequestConfigurationProvider.tsx',
    ['test/package/module-boundaries.test.ts'],
  ],
  ['packages/topos-app/vitest.alias.ts', ['test/package/core-from-src.test.ts']],
];
