import { type McpServerRow } from '@/features/mcp/model/mcp-types.js';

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
