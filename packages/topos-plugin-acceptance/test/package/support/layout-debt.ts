/**
 * 插件自拼平台存储布局的存量（第二轮审计 S1–S4）。**只许缩短，不许增长**；每一条都必须仍然命中，
 * 理由必须写清「为什么现在改不掉」。判据本身不得放宽——改成 `dataDir` / `userDataDocKey` / 作用域句柄，
 * 或者向平台要一个缺的原语。要读旧布局做一次性搬家的，走 `*legacy-migration*.ts`（见 `control/rules/plugin-boundary.md`）。
 *
 * 现为空：最后一批（外部 Agent 的分层文档键与事件目录）已改走平台原语并带一次性搬家。
 */
export const LAYOUT_DEBT: Readonly<Record<string, string>> = {};
