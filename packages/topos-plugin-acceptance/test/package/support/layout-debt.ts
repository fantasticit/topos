/**
 * 插件自拼平台存储布局的存量（第二轮审计 S1–S4）。**只许缩短，不许增长**；每一条都必须仍然命中，
 * 理由必须写清「为什么现在改不掉」。判据本身不得放宽——改成 `dataDir` / `userDataDocKey` / 作用域句柄，
 * 或者向平台要一个缺的原语。
 */
const EXTERNAL_AGENT =
  '外部 Agent 插件自带一套用户 / 工作区分层键（`k-` 编码）并已有用户数据落在这些位置；改走 `userDataDocKey` / 作用域句柄需要带迁移（审计 S1）。';

export const LAYOUT_DEBT: Readonly<Record<string, string>> = {
  'packages/topos-plugin-app-theme/src/store.ts':
    '用户主题存在 `<home>/desktop/themes`，是用户已有数据的落点，改走 `dataDir` 需要迁移（审计 S2）。',
  'packages/topos-plugin-external-agent/src/node/cli-paths.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/node/host-runtime.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/node/session-input/file-references.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/node/session-input/held-queues.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/node/standalone-runtime.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/scope.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/service.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/task-repository.ts': EXTERNAL_AGENT,
};
