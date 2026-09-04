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
import type {
  LibraryRow,
  ListedAsset,
  ListedModel,
  ListedModelChannel,
  ListedWorkspace,
} from './live-state.js';
/*
 * **取数据形状，不取组件。** 从 `TeamBoard.js` 取这两样，会把整条
 * `TeamBoard → ProcessCard → MarkdownBody → Shiki + Mermaid` 拖进「连宿主」这条路径。
 */
import { emptyBoard, emptyCursor, type TeamBoardData } from './team-board-data.js';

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
      createdAt?: unknown;
      title?: unknown;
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
        /*
         * **不是数字就当没有**，不拿 0 顶上：0 会把这条任务钉死在时间轴的开头，
         * 于是一条刚建的任务排到列表最下面——而那正是这一位要治的病。
         */
        ...(typeof item.createdAt === 'number' ? { createdAt: item.createdAt } : {}),
        /*
         * **空串当没有**：缺席的意思是"这条还没有标题"，界面据此摆占位文案；一个空串
         * 走下去会让侧栏那一行变成一片空白，而屏幕上没有任何东西说得出为什么。
         */
        ...(typeof item.title === 'string' && item.title !== '' ? { title: item.title } : {}),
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

export function asModelDoc(value: unknown): {
  currentId: string | null;
  channels: ListedModelChannel[];
  profiles: ListedModel[];
} {
  if (typeof value !== 'object' || value === null) {
    return { currentId: null, channels: [], profiles: [] };
  }
  const doc = value as { currentId?: unknown; channels?: unknown; profiles?: unknown };
  return {
    currentId: typeof doc.currentId === 'string' ? doc.currentId : null,
    channels: asModelChannels(doc.channels),
    profiles: asRows(doc.profiles).flatMap((row) => {
      if (typeof row !== 'object' || row === null) {
        return [];
      }
      const item = row as {
        id?: unknown;
        displayName?: unknown;
        channelId?: unknown;
        channelDisplayName?: unknown;
        remoteModelId?: unknown;
        purpose?: unknown;
        inputModalities?: unknown;
        outputModalities?: unknown;
        defaults?: unknown;
        references?: unknown;
        available?: unknown;
        fillUsage?: unknown;
        contextWindow?: unknown;
        rpmLimit?: unknown;
        usageScope?: unknown;
      };
      if (
        typeof item.id !== 'string' ||
        typeof item.channelId !== 'string' ||
        typeof item.remoteModelId !== 'string'
      ) {
        return [];
      }
      const purpose =
        item.purpose === 'chat' ||
        item.purpose === 'embedding' ||
        item.purpose === 'rerank' ||
        item.purpose === 'image-generation' ||
        item.purpose === 'unclassified'
          ? item.purpose
          : 'unclassified';
      const modalities = (raw: unknown) =>
        (Array.isArray(raw) ? raw : []).filter(
          (entry): entry is 'text' | 'image' | 'audio' | 'video' =>
            entry === 'text' || entry === 'image' || entry === 'audio' || entry === 'video',
        );
      return [
        {
          id: item.id,
          channelId: item.channelId,
          displayName: typeof item.displayName === 'string' ? item.displayName : item.id,
          channelDisplayName:
            typeof item.channelDisplayName === 'string' ? item.channelDisplayName : '',
          remoteModelId: item.remoteModelId,
          purpose,
          inputModalities: modalities(item.inputModalities),
          outputModalities: modalities(item.outputModalities),
          defaults:
            typeof item.defaults === 'object' && item.defaults !== null
              ? (item.defaults as Record<string, unknown> & { purpose: string })
              : { purpose },
          references: Array.isArray(item.references)
            ? item.references.filter((entry): entry is string => typeof entry === 'string')
            : [],
          available: item.available !== false,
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

function asModelChannels(value: unknown): ListedModelChannel[] {
  return asRows(value).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const channel = row as Record<string, unknown>;
    if (
      typeof channel.id !== 'string' ||
      typeof channel.displayName !== 'string' ||
      typeof channel.baseUrl !== 'string'
    ) {
      return [];
    }
    return [
      {
        id: channel.id,
        displayName: channel.displayName,
        ...(typeof channel.providerId === 'string' ? { providerId: channel.providerId } : {}),
        protocol: 'openai-compatible',
        baseUrl: channel.baseUrl,
        auth: channel.auth === 'none' ? 'none' : 'bearer',
        apiKeySet: channel.apiKeySet === true,
      },
    ];
  });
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
/**
 * 一个可选的文本字段：**是非空字符串才带上，否则整个缺席**。
 *
 * 不给空串是有讲究的：下游按"有没有这一栏"决定写不写它（`personLabelOf`），
 * 一个空串会让「人名 · 职业」变成一个孤零零的间隔号。
 */
function textField(key: string, value: unknown): Record<string, string> {
  return typeof value === 'string' && value.trim() !== '' ? { [key]: value } : {};
}

export function asAssets(value: unknown): ListedAsset[] {
  return asRows(value).flatMap((row) => {
    if (typeof row === 'string') {
      return row === '' ? [] : [{ name: row }];
    }
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as {
      name?: unknown;
      description?: unknown;
      displayName?: unknown;
      profession?: unknown;
      origin?: unknown;
      removable?: unknown;
    };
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
        /*
         * **展示面那两栏一路带下去。** 后台早就在报（`expert.list` 走
         * `expertDisplayOf`），而这里此前只挑了名字与描述——于是清单上是一排
         * `engineer`、`product-director` 这样的文件名，那两栏一个字都没上屏，
         * 且没有任何一处会报错。技能没有这两栏，缺席是常态。
         */
        ...textField('displayName', item.displayName),
        ...textField('profession', item.profession),
        ...(item.removable === true && (item.origin === 'user' || item.origin === 'workspace')
          ? { removable: true as const, origin: item.origin }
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

/**
 * 每个团队叫什么、一句话是什么（后台的 `displays`）。
 *
 * 回的是一张**按名字查**的表：两份名单（工作区自己的 / 包自带的）是分开报的，
 * 而展示面对两份都适用——按名字查一次，比把它拆成两份跟着走要少一处会漂移的地方。
 *
 * **查不到就是没有**：团章坏掉的那一个照样在名单里，只是没有名字可写（`personLabelOf`
 * 会退到标识）。
 */
export function asTeamDisplays(value: unknown): Map<string, ListedAsset> {
  if (typeof value !== 'object' || value === null) {
    return new Map();
  }
  const rows = asAssets((value as { displays?: unknown }).displays);
  return new Map(rows.map((row) => [row.name, row]));
}

/**
 * 团长在各主题上读到哪儿。**认不出的一律丢掉，不猜。**
 *
 * 一个坏掉的水位比没有更危险：它会把还没看过的结论算成已读，而那些结论从此不再冒头，
 * 且没有任何一处会报错。丢掉之后退化成"这个主题一条都没读过"——多看一遍，可自愈。
 *
 * **两处都走 `emptyCursor()`，不是 `{}`。** 主题是模型自由填的字符串，而 `{}` 带着
 * `Object.prototype`：主题叫 `toString` 的那条结论，查表拿到的是一个函数而不是
 * `undefined`，`seq > Function` 经 `NaN` 恒为 `false`——它从写下那一刻起永远算「已读」。
 * 空的那一份同样中招，所以早返回也得走（完整论证在 `@topos/plugin-team/cursor` 的
 * `emptyCursor` 上）。
 */
function asCursor(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null) {
    return emptyCursor();
  }
  const out: Record<string, number> = emptyCursor();
  for (const [topic, seq] of Object.entries(value)) {
    if (typeof seq === 'number' && Number.isInteger(seq) && seq >= 0) {
      out[topic] = seq;
    }
  }
  return out;
}

export function asBoard(value: unknown): TeamBoardData {
  if (typeof value !== 'object' || value === null) {
    return emptyBoard();
  }
  const body = value as { topics?: unknown; entries?: unknown; cursor?: unknown };
  return {
    cursor: asCursor(body.cursor),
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
