import { fail } from './manifest-fields.js';
import type { PluginFileSourceDeclaration, PluginMentionSourceDeclaration } from './types.js';

const NAME = 'toposPlugin.declares.peerOnlyControls';

/** 平台替界面调用的那些方法（来源声明里点名的 control）；它们不能只供插件间调用。 */
function appInvokedMethodsOf(
  fileSources: readonly PluginFileSourceDeclaration[] | undefined,
  mentionSources: readonly PluginMentionSourceDeclaration[] | undefined,
): ReadonlySet<string> {
  const methods = new Set<string>();
  for (const source of fileSources ?? []) {
    for (const method of [
      source.list,
      source.read,
      source.thumbnail,
      source.explain,
      source.reveal,
    ]) {
      if (method !== undefined) {
        methods.add(method);
      }
    }
  }
  for (const source of mentionSources ?? []) {
    methods.add(source.list);
    if (source.imageRead !== undefined) {
      methods.add(source.imageRead);
    }
  }
  return methods;
}

/**
 * `declares.peerOnlyControls`：只供其它插件经 `peers.call` 调用的 control 方法名。
 *
 * 每一项必须是本插件 `declares.controls` 里声明过的方法、不得重复，也不得是来源声明（文件来源、
 * `@` 候选来源）里点名的方法——那些由 App 经 `plugin.call` 调用，标成仅限插件间调用即永远调不通。
 */
export function parsePeerOnlyControls(
  value: unknown,
  controls: readonly string[],
  fileSources: readonly PluginFileSourceDeclaration[] | undefined,
  mentionSources: readonly PluginMentionSourceDeclaration[] | undefined,
): readonly string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    return fail(`${NAME} 必须是字符串数组。`);
  }
  const methods = value as readonly string[];
  if (new Set(methods).size !== methods.length) {
    return fail(`${NAME} 不得重复。`);
  }
  const appInvoked = appInvokedMethodsOf(fileSources, mentionSources);
  for (const method of methods) {
    if (!controls.includes(method)) {
      return fail(`${NAME} 只能标注本插件 declares.controls 中声明过的方法名。`);
    }
    if (appInvoked.has(method)) {
      return fail(`${NAME} 不得包含来源声明点名的方法：「${method}」由界面调用。`);
    }
  }
  return Object.freeze([...methods]);
}
