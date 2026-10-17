/**
 * 插件自拼平台存储布局的存量（第二轮审计 S1–S4）。**只许缩短，不许增长**；每一条都必须仍然命中，
 * 理由必须写清「为什么现在改不掉」。判据本身不得放宽——改成 `dataDir` / `userDataDocKey` / 作用域句柄，
 * 或者向平台要一个缺的原语。
 */
const EXTERNAL_AGENT =
  '外部 Agent 插件自带一套用户 / 工作区分层键（`k-` 编码）并已有用户数据落在这些位置；改走 `userDataDocKey` / 作用域句柄需要带迁移（审计 S1）。';
const SKILL_HOME_ROOT =
  '技能目录 `<home>/skills` 是对用户公开的安装位置（用户可以手放文件），改走 `dataDir` 要搬用户已有数据并改说明文字，需要迁移方案（审计 S2）。';
const AUTOMATION_HOME_ROOT =
  '定时任务把 DocStore 键段拼成磁盘目录或在家目录根下占隐藏锁目录，缺平台的「用户数据绝对目录」原语（审计 S2 / S3）。';

export const LAYOUT_DEBT: Readonly<Record<string, string>> = {
  'packages/topos-plugin-app-theme/src/store.ts':
    '用户主题存在 `<home>/desktop/themes`，是用户已有数据的落点，改走 `dataDir` 需要迁移（审计 S2）。',
  'packages/topos-plugin-automation/src/node/diagnostics/export.ts': AUTOMATION_HOME_ROOT,
  'packages/topos-plugin-automation/src/node/scheduler-progress.ts': AUTOMATION_HOME_ROOT,
  'packages/topos-plugin-automation/src/node/task-mutation-coordinator.ts': AUTOMATION_HOME_ROOT,
  'packages/topos-plugin-automation/src/node/wiring.ts': AUTOMATION_HOME_ROOT,
  'packages/topos-plugin-external-agent/src/node/cli-paths.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/node/host-runtime.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/node/session-input/file-references.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/node/session-input/held-queues.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/node/standalone-runtime.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/scope.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/service.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/task-repository.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-memory/src/node/mutation-coordinator.ts':
    '记忆的写锁目录 `.topos-memory-locks` 直接落在家目录根下，缺平台给的「插件私有锁目录」原语（审计 L2）。',
  'packages/topos-plugin-skill/src/assets.ts': SKILL_HOME_ROOT,
  'packages/topos-plugin-skill/src/cli-command.ts': SKILL_HOME_ROOT,
  'packages/topos-plugin-skill/src/control.ts': SKILL_HOME_ROOT,
  'packages/topos-plugin-skill/src/install.ts':
    '技能安装的暂存目录 `.topos-installing-*` 必须与目标目录同卷才能原子改名，跟随 `<home>/skills` 一起迁移（审计 L2）。',
  'packages/topos-plugin-skill/src/management-control.ts': SKILL_HOME_ROOT,
  'packages/topos-plugin-skill/src/runtime.ts': SKILL_HOME_ROOT,
};
