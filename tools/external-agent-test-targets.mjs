/** 外部会话的公开接线与操作闭环共用这组回归；视觉夹具不启动真实宿主。 */
const EXTERNAL_UI_TESTS = [
  'test/features/external-agent/application/use-external-tasks.test.ts',
  'test/features/external-agent/ui/external-agent.test.tsx',
  'test/features/external-agent/ui/external-controls.test.tsx',
  'test/integration/external-engine-workflow.test.tsx',
  'test/package/module-boundaries.test.ts',
  'test/integration/overlay-wrappers.test.ts',
  'test/shared/theme/tone-tokens-defined.test.ts',
];
const EXTERNAL_UI_FILES = [
  'gallery/external-agent-preview.html',
  'gallery/external-agent-preview.tsx',
  'vite.external-preview.config.ts',
  'src/app/composition/use-external-workflow.tsx',
  'src/features/external-agent/application/use-external-tasks.ts',
  'src/features/external-agent/data/port.ts',
  'src/features/external-agent/index.ts',
  'src/features/external-agent/model/types.ts',
  'src/features/external-agent/ui/ExternalAgentCenter.tsx',
  'src/features/external-agent/ui/ExternalComposer.tsx',
  'src/features/external-agent/ui/ExternalTaskDetails.tsx',
  'src/features/external-agent/ui/ExternalTasks.tsx',
  'src/features/external-agent/ui/NewEngineSession.tsx',
  'src/features/external-agent/ui/external-agent.module.css',
];
export const EXTERNAL_AGENT_TEST_TARGETS = [
  ...EXTERNAL_UI_FILES.map((file) => [`packages/topos-app/${file}`, EXTERNAL_UI_TESTS]),
  ['tools/external-agent-test-targets.mjs', ['affected-tests.test.ts']],
];
