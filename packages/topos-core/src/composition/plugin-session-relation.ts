import type { PluginDerivedSession } from './plugin-contributions.js';

/** 历史标识归属只读声明；最近分隔符确定直接父节点，不受当前能力开关影响。 */
export function pluginSessionRelationOf(
  sessionId: string,
  declarations: readonly PluginDerivedSession[],
):
  | {
      readonly parentSessionId: string;
      readonly relationId: string;
      readonly attribution: 'invocation' | 'parent';
    }
  | undefined {
  const found = declarations
    .map((declaration) => ({
      declaration,
      offset: declaration.marker === '' ? -1 : sessionId.lastIndexOf(declaration.marker),
    }))
    .filter(
      ({ declaration, offset }) =>
        offset > 0 && offset + declaration.marker.length < sessionId.length,
    )
    .sort(
      (a, b) => b.offset - a.offset || b.declaration.marker.length - a.declaration.marker.length,
    );
  const nearest = found[0];
  if (!nearest) {
    return undefined;
  }
  return {
    parentSessionId: sessionId.slice(0, nearest.offset),
    relationId: sessionId.slice(nearest.offset + nearest.declaration.marker.length),
    attribution: nearest.declaration.attribution,
  };
}
