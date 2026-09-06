import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { asRows } from '@/shared/lib/parse-rows.js';

export function asWorkspaces(value: unknown): ListedWorkspace[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as { id?: unknown; name?: unknown };
    if (typeof item.id !== 'string') {
      return [];
    }
    return [{ id: item.id, name: typeof item.name === 'string' ? item.name : item.id }];
  });
}

export function asWorkspace(value: unknown): ListedWorkspace {
  const [first] = asWorkspaces([value]);
  if (first === undefined) {
    throw new Error(
      '后台服务返回的工作区数据格式无法识别。这通常是应用与后台服务版本不一致所致，请重启应用。',
    );
  }
  return first;
}
