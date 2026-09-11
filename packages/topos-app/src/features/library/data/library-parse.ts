import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { asRows } from '@/shared/lib/parse-rows.js';

/**
 * 一页产物：**行 + 宿主按上限没回的件数**。
 *
 * 实测事故：一条会话下面躺着 61,094 件产物，`library.search-all { sessionId }` 答出
 * 38.5 MB，整份进 webview、进 React 状态——打开那条会话就是白屏。上限因此在宿主
 * 那一侧生效（`topos-host/src/library-rpc.ts` 的 `libraryPageOf`）。
 *
 * **没回的那几件必须有个落点**：截断之后界面要说得出「共 N 件，此处显示最近 M 件」。
 * 少了它，降级就成了静默少显示，而用户会以为产物丢了。
 */
export interface LibraryPage {
  readonly rows: LibraryRow[];
  /** 宿主按上限**没有回**的件数。0 即这一份是全的。 */
  readonly omitted: number;
}

/**
 * 线上那份东西 → 一页产物。**两种形状都认**。
 *
 * 老版本 sidecar 回的是裸数组（那时还没有上限这回事），当成"全的"处理即可——
 * 把它判成非法会让整页在一次版本错配上塌掉，而代价至多是没有那句降级交代。
 */
export function asLibraryPage(value: unknown): LibraryPage {
  if (Array.isArray(value)) {
    return { rows: asLibrary(value), omitted: 0 };
  }
  if (typeof value !== 'object' || value === null) {
    return { rows: [], omitted: 0 };
  }
  const page = value as { items?: unknown; total?: unknown };
  const rows = asLibrary(page.items);
  const total = typeof page.total === 'number' ? page.total : rows.length;
  // 夹到非负：总数比行数还小只可能是宿主答错了，而一个负数会在界面上印出来。
  return { rows, omitted: Math.max(0, total - rows.length) };
}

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
