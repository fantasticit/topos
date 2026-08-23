/**
 * 把宿主回来的 JSON 认成界面的形状。
 *
 * **从 `host-commands.ts` 分出来**：那份文件到了有效行上限，而这一块自成一件事——
 * 它不认识命令、不发 action，只负责"这坨 unknown 里有没有我要的字段"。
 *
 * 三条纪律：认不出的字段**丢掉而不是抛错**（一次协议增补不该让整页白屏）、
 * 必填缺失才抛（那种响应继续走下去只会在更远的地方炸）、不在这里补默认值
 * （默认值是决策，属于调用方）。
 */
import type { UiSession } from './app-state.js';
import { pendingRequestsOf } from './pending-request.js';
import type { LibraryRow, ListedAsset, ListedModel, ListedWorkspace } from './live-state.js';
/*
 * **取数据形状，不取组件。** 从 `TeamBoard.js` 取这两样，会把整条
 * `TeamBoard → ProcessCard → MarkdownBody → Shiki + Mermaid` 拖进「连宿主」这条路径。
 */
import { emptyBoard, type TeamBoardData } from './team-board-data.js';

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

export function asSessions(value: unknown): UiSession[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as {
      sessionId?: unknown;
      workspaceId?: unknown;
      phase?: unknown;
      pendingRequests?: unknown;
    };
    if (typeof item.sessionId !== 'string' || typeof item.workspaceId !== 'string') {
      return [];
    }
    return [
      {
        sessionId: item.sessionId,
        workspaceId: item.workspaceId,
        phase: typeof item.phase === 'string' ? (item.phase as UiSession['phase']) : 'idle',
        pendingRequests: pendingRequestsOf(item.pendingRequests),
      },
    ];
  });
}

export function asSession(value: unknown): UiSession {
  const [first] = asSessions([value]);
  if (first === undefined) {
    throw new Error(
      '后台服务返回的会话数据格式无法识别。这通常是应用与后台服务版本不一致所致，请重启应用。',
    );
  }
  return first;
}

export function asModelDoc(value: unknown): { currentId: string | null; profiles: ListedModel[] } {
  if (typeof value !== 'object' || value === null) {
    return { currentId: null, profiles: [] };
  }
  const doc = value as { currentId?: unknown; profiles?: unknown };
  return {
    currentId: typeof doc.currentId === 'string' ? doc.currentId : null,
    profiles: asRows(doc.profiles).flatMap((row) => {
      if (typeof row !== 'object' || row === null) {
        return [];
      }
      const item = row as {
        id?: unknown;
        displayName?: unknown;
        baseUrl?: unknown;
        model?: unknown;
        apiKeySet?: unknown;
        fillUsage?: unknown;
        contextWindow?: unknown;
        rpmLimit?: unknown;
        usageScope?: unknown;
      };
      if (typeof item.id !== 'string') {
        return [];
      }
      return [
        {
          id: item.id,
          displayName: typeof item.displayName === 'string' ? item.displayName : item.id,
          baseUrl: typeof item.baseUrl === 'string' ? item.baseUrl : '',
          model: typeof item.model === 'string' ? item.model : '',
          apiKeySet: item.apiKeySet === true,
          /*
           * `upsertModelProfile` 是整条替换，因此这几项一个都不能在这里丢：丢掉就等于
           * 一次"改个密钥"把用户手配的东西清空，而屏幕上没有任何区别。
           *
           * `contextWindow` 与 `rpmLimit` 界面还真的编辑（表单里各占一格），它们
           * 读不回来的话那两格永远显示空白——而空白在保存时的语义正是"取消配置"。
           */
          ...(Array.isArray(item.fillUsage) ? { fillUsage: item.fillUsage as string[] } : {}),
          ...(typeof item.contextWindow === 'number' ? { contextWindow: item.contextWindow } : {}),
          ...(typeof item.rpmLimit === 'number' ? { rpmLimit: item.rpmLimit } : {}),
          ...(typeof item.usageScope === 'string' ? { usageScope: item.usageScope } : {}),
        },
      ];
    }),
  };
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
      workspaceId?: unknown;
      digest?: unknown;
      delivered?: unknown;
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
        // 出处只有跨空间那一档才有；单空间那档里所有行同源，带上它是噪声。
        ...(typeof item.workspaceId === 'string' ? { workspaceId: item.workspaceId } : {}),
        // 摘要用来折叠历史残渣（同一份字节两条记录），老宿主没有这个字段。
        ...(typeof item.digest === 'string' ? { digest: item.digest } : {}),
        // 「交付目录里那个文件还在不在」。**不给缺省值**：老宿主不回它，而
        // 补一个 false 会把每一行都说成"盘上没了"——那是凭空造一个事实。
        ...(typeof item.delivered === 'boolean' ? { delivered: item.delivered } : {}),
      },
    ];
  });
}

/**
 * 资产清单：`{ name, description? }`。
 *
 * **纯字符串数组也认**——那是老版本 sidecar 的形态。桌面端与宿主是两个进程、各自
 * 升级，不认它的后果是技能栏整个空掉：用户以为技能都没了，而它们全在，模型也还在用。
 */
export function asAssets(value: unknown): ListedAsset[] {
  return asRows(value).flatMap((row) => {
    if (typeof row === 'string') {
      return row === '' ? [] : [{ name: row }];
    }
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as { name?: unknown; description?: unknown };
    if (typeof item.name !== 'string') {
      return [];
    }
    return [
      {
        name: item.name,
        // 抠不出描述不等于不存在：缺了它照常列出这一条，只是少一行字。
        ...(typeof item.description === 'string' && item.description !== ''
          ? { description: item.description }
          : {}),
      },
    ];
  });
}

export function asStrings(value: unknown): string[] {
  return asRows(value).filter((item): item is string => typeof item === 'string');
}

export function asRows(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asTeamNames(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  return asStrings((value as { names?: unknown }).names);
}

/**
 * 包自带的那几个团队。**与 `names` 分开**：合成一份就分不出"这个团队在不在我的
 * 工作区里"，而选择器要把这件事显示出来（改它要去哪儿改，取决于它住在哪儿）。
 */
export function asBuiltinTeamNames(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  return asStrings((value as { builtin?: unknown }).builtin);
}

export function asBoard(value: unknown): TeamBoardData {
  if (typeof value !== 'object' || value === null) {
    return emptyBoard();
  }
  const body = value as { topics?: unknown; entries?: unknown };
  return {
    topics: asStrings(body.topics),
    entries: asRows(body.entries).flatMap((row) => {
      if (typeof row !== 'object' || row === null) {
        return [];
      }
      const item = row as {
        seq?: unknown;
        by?: unknown;
        topic?: unknown;
        content?: unknown;
        at?: unknown;
      };
      if (typeof item.seq !== 'number' || typeof item.topic !== 'string') {
        return [];
      }
      return [
        {
          seq: item.seq,
          by: typeof item.by === 'string' ? item.by : '',
          topic: item.topic,
          content: typeof item.content === 'string' ? item.content : '',
          at: typeof item.at === 'number' ? item.at : 0,
        },
      ];
    }),
  };
}
