/**
 * 插件自拼平台存储布局的存量（第二轮审计 S1–S4）。**只许缩短，不许增长**；每一条都必须仍然命中，
 * 理由必须写清「为什么现在改不掉」。判据本身不得放宽——改成 `dataDir` / `userDataDocKey` / 作用域句柄，
 * 或者向平台要一个缺的原语。
 */
const EXTERNAL_AGENT =
  '外部 Agent 的任务 / 绑定 / 收件箱文档键（`topos.external-agent/users/k-<uid>/workspaces/k-<wsid>/…`）与任务事件目录自带用户 / 工作区分层，已有用户数据落在这些位置；改走 `userDataDocKey` 必须一次性搬家，而搬家代码本身要写出旧布局的 `users` / `workspaces` 字面量，正是本门禁拦的那一类，名单又不许增长，需要先裁决迁移代码的放行方式（审计 S1）。';

export const LAYOUT_DEBT: Readonly<Record<string, string>> = {
  'packages/topos-plugin-external-agent/src/node/session-input/held-queues.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/scope.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/service.ts': EXTERNAL_AGENT,
  'packages/topos-plugin-external-agent/src/task-repository.ts': EXTERNAL_AGENT,
};
