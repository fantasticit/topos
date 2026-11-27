/**
 * 插件自拼平台存储布局的存量（存储布局审计）。**只许缩短，不许增长**；每一条都必须仍然命中，
 * 理由必须写清「为什么现在改不掉」。判据本身不得放宽——改成 `dataDir` / `userDataDocKey` / 作用域句柄，
 * 或者向平台要一个缺的原语。要读旧布局做一次性搬家的，走 `*legacy-migration*.ts`（见 `control/rules/plugin-boundary.md`）。
 *
 * 旧布局存量已清零；下列远端 API 误命中按用户 2026-11-26 裁决登记，仍由守卫扫描并要求持续命中。
 */
export const LAYOUT_DEBT: Readonly<Record<string, string>> = {
  'packages/topos-assistant-channel-discord/src/adapter.ts':
    'users/@me 是远端 REST API 的当前账号路径，仅交给远端请求客户端；不读写平台磁盘，不表达本机用户目录布局。按用户裁决豁免此误命中，原路径保持完整且守卫必须继续命中该文件。',
};
