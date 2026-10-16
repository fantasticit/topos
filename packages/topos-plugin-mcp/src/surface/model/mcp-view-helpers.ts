import { type McpServerBase, type McpServerRow } from '@/surface/model/mcp-types.js';

export type McpToolLoadingValue = NonNullable<McpServerBase['toolLoading']>;

/**
 * 工具加载的有效值：这一格缺席按按需加载读。界面上卡片、详情、编辑器初值都读这一处；
 * 缺省与宿主 `config.ts` 的 `DEFAULT_MCP_TOOL_LOADING` 同值（界面这一侧引不动那个 node 模块）。
 */
export function toolLoadingOf(server: Pick<McpServerBase, 'toolLoading'>): McpToolLoadingValue {
  return server.toolLoading ?? 'deferred';
}

export function linesOf(raw: string): readonly string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function secretSummary(server: McpServerRow): string {
  if (server.transport === 'stdio') {
    return Object.keys(server.env ?? {}).join('、') || '无';
  }
  return (
    [...(server.bearer === undefined ? [] : ['Bearer']), ...Object.keys(server.headers ?? {})].join(
      '、',
    ) || '无'
  );
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function secretPatchesOf(raw: string): Record<string, unknown> {
  return Object.fromEntries(
    linesOf(raw).map((line) => {
      const at = line.indexOf('=');
      if (at <= 0) {
        throw new Error('秘密字段必须使用 NAME=VALUE。');
      }
      const name = line.slice(0, at).trim();
      const value = line.slice(at + 1);
      if (value === '') {
        return [name, { operation: 'delete' }];
      }
      return [name, replacementPatch(value)];
    }),
  );
}

export function secretPatchOf(raw: string, clear: boolean): Record<string, unknown> {
  if (clear) {
    return { operation: 'delete' };
  }
  return raw === '' ? { operation: 'preserve' } : replacementPatch(raw);
}

function replacementPatch(raw: string): Record<string, unknown> {
  const match = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(raw);
  return {
    operation: 'replace',
    value: match === null ? { source: 'literal', value: raw } : { source: 'env', name: match[1] },
  };
}
