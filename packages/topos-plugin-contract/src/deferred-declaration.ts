import { arrayOf, fail, objectOf, rejectUnknown, stringOf } from './manifest-fields.js';
import type { PluginDeferredDeclaration } from './types.js';

/** 组名语法：短词，进 `load_capability` 的入参枚举与会话日志，改字即改日志里的键。 */
export const DEFERRED_GROUP_ID_GRAMMAR = /^[a-z][a-z0-9-]{0,31}$/u;

const NAME = 'toposPlugin.declares.deferred';
const KEYS = ['id', 'title', 'summary', 'tools', 'prompts'] as const;

function uniqueStrings(value: unknown, name: string): readonly string[] {
  const items = arrayOf(value, name);
  if (items.some((item) => typeof item !== 'string' || item.trim() === '')) {
    return fail(`${name} 必须是非空字符串数组。`);
  }
  if (new Set(items).size !== items.length) {
    return fail(`${name} 不得重复。`);
  }
  return Object.freeze([...(items as readonly string[])]);
}

function groupOf(
  value: unknown,
  index: number,
  toolIds: ReadonlySet<string>,
): PluginDeferredDeclaration {
  const name = `${NAME}[${String(index)}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, KEYS, name);
  const id = stringOf(raw.id, `${name}.id`);
  if (!DEFERRED_GROUP_ID_GRAMMAR.test(id)) {
    return fail(`${name}.id 必须匹配 ${DEFERRED_GROUP_ID_GRAMMAR.source}。`);
  }
  const tools = uniqueStrings(raw.tools, `${name}.tools`);
  if (tools.length === 0) {
    return fail(`${name}.tools 至少要有一件工具。`);
  }
  const unknown = tools.find((tool) => !toolIds.has(tool));
  if (unknown !== undefined) {
    return fail(`${name}.tools 引用了未在 toposPlugin.declares.tools 声明的工具 ${unknown}。`);
  }
  return Object.freeze({
    id,
    ...(raw.title === undefined ? {} : { title: stringOf(raw.title, `${name}.title`) }),
    summary: stringOf(raw.summary, `${name}.summary`),
    tools,
    prompts: uniqueStrings(raw.prompts ?? [], `${name}.prompts`),
  });
}

/**
 * 解析延迟加载组：插件声明哪些工具与提示词节平时不进模型请求，由模型按需展开。
 *
 * 组名插件内唯一；一件工具至多属于一组（属于两组时「展开哪一组才让它出现」没有唯一答案）。
 * 节 id 在这里只校验语法与去重——它们指向插件提示词目录里的 md，解析阶段不读文件；
 * 节不存在由装配处 fail-closed（core 的 `DEFERRED_SECTION_NOT_FOUND`）。
 */
export function parseDeferredDeclarations(
  value: unknown,
  toolIds: readonly string[],
): readonly PluginDeferredDeclaration[] {
  const known = new Set(toolIds);
  const groups = arrayOf(value, NAME).map((item, index) => groupOf(item, index, known));
  const ids = new Set<string>();
  const owners = new Map<string, string>();
  for (const group of groups) {
    if (ids.has(group.id)) {
      return fail(`${NAME} 的组名 ${group.id} 重复。`);
    }
    ids.add(group.id);
    for (const tool of group.tools) {
      const owner = owners.get(tool);
      if (owner !== undefined) {
        return fail(`${NAME} 中工具 ${tool} 同时属于 ${owner} 与 ${group.id}。`);
      }
      owners.set(tool, group.id);
    }
  }
  return Object.freeze(groups);
}
