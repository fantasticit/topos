import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { asRows } from '@/shared/lib/parse-rows.js';

export function asLibrary(value: unknown): LibraryRow[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as {
      id?: unknown;
      name?: unknown;
      kind?: unknown;
      status?: unknown;
      bytes?: unknown;
      createdAt?: unknown;
      mediaType?: unknown;
      sessionId?: unknown;
      runId?: unknown;
      workspaceId?: unknown;
      digest?: unknown;
      delivered?: unknown;
      canDeleteFile?: unknown;
    };
    if (typeof item.id !== 'string') {
      return [];
    }
    return [
      {
        id: item.id,
        name: typeof item.name === 'string' ? item.name : item.id,
        kind: typeof item.kind === 'string' ? item.kind : 'blob',
        status: typeof item.status === 'string' ? item.status : 'available',
        bytes: typeof item.bytes === 'number' ? item.bytes : 0,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
        mediaType: typeof item.mediaType === 'string' ? item.mediaType : 'application/octet-stream',
        sessionId: typeof item.sessionId === 'string' ? item.sessionId : '',
        ...(typeof item.runId === 'string' ? { runId: item.runId } : {}),
        // 出处只有跨空间那一档才有；单空间那档里所有行同源，带上它是噪声。
        ...(typeof item.workspaceId === 'string' ? { workspaceId: item.workspaceId } : {}),
        // 摘要用来折叠历史残渣（同一份字节两条记录），老宿主没有这个字段。
        ...(typeof item.digest === 'string' ? { digest: item.digest } : {}),
        // 「交付目录里那个文件还在不在」。**不给缺省值**：老宿主不回它，而
        // 补一个 false 会把每一行都说成"盘上没了"——那是凭空造一个事实。
        ...(typeof item.delivered === 'boolean' ? { delivered: item.delivered } : {}),
        ...(typeof item.canDeleteFile === 'boolean' ? { canDeleteFile: item.canDeleteFile } : {}),
      },
    ];
  });
}
