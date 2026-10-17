/**
 * manifest `declares.readiness`：插件自报「开着，但还差一件事才可用」（`topos-plugin-readiness-status`）。
 *
 * 平台只认一个方法名——本插件 `declares.controls` 里声明过的 control。宿主列插件时替启用中的插件
 * 调它一次，把答复里那句话并进卡片的 `needsConfig`。平台不解释「差什么」：找不到外部程序、
 * 没配服务器、缺密钥，都是插件自己判断、自己措辞。
 */
import { fail, objectOf, rejectUnknown } from './manifest-fields.js';

const NAME = 'toposPlugin.declares.readiness';
const DECLARATION_KEYS = ['status'] as const;

/** 一句「已启用，但……」后半句的上限：卡片上两三行放得下，配置的路径也装得进去。 */
export const PLUGIN_READINESS_TEXT_LIMIT = 400;

export interface PluginReadinessDeclaration {
  /** 答复就绪状态的 control 方法名。 */
  readonly status: string;
}

/** 就绪 control 的答复：可用，或差一件用户能补上的事（面向用户的一句话）。 */
export type PluginReadiness =
  { readonly ready: true } | { readonly ready: false; readonly needsConfig: string };

/**
 * 解析 `declares.readiness`。方法必须是本插件声明过的 control，且不得标成仅限插件间调用——
 * 宿主替界面调用它，标成仅限插件间调用即永远调不通。
 */
export function parseReadinessDeclaration(
  value: unknown,
  controls: readonly string[],
  peerOnlyControls: readonly string[] | undefined,
): PluginReadinessDeclaration {
  const raw = objectOf(value, NAME);
  rejectUnknown(raw, DECLARATION_KEYS, NAME);
  if (typeof raw.status !== 'string' || !controls.includes(raw.status)) {
    return fail(`${NAME}.status 必须是本插件 declares.controls 中声明过的方法名。`);
  }
  if (peerOnlyControls?.includes(raw.status) === true) {
    return fail(`${NAME}.status 不得是 declares.peerOnlyControls 中的方法：它由宿主调用。`);
  }
  return Object.freeze({ status: raw.status });
}

/**
 * 解码就绪 control 的答复；认不出（形状不对、话是空的或过长）答 `undefined`——
 * 宿主据此当作「不知道」，不替插件编一句话。
 */
export function pluginReadinessOf(value: unknown): PluginReadiness | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Readonly<Record<string, unknown>>;
  if (raw.ready === true) {
    return Object.freeze({ ready: true as const });
  }
  if (raw.ready !== false || typeof raw.needsConfig !== 'string') {
    return undefined;
  }
  // 先去掉两端空白再量长度：插件多带的换行、空格不该让一句合法的话被当成过长。
  const text = raw.needsConfig.trim();
  if (text === '' || text.length > PLUGIN_READINESS_TEXT_LIMIT) {
    return undefined;
  }
  return Object.freeze({ ready: false as const, needsConfig: text });
}
