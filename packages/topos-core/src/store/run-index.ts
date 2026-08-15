/**
 * 运行索引：`runId` → 这次运行落在哪个用户 / 工作区 / 会话。
 *
 * ## 为什么它必须在库里
 *
 * 运行标识在协议里有两处：帧头与 `run.started`。**两处都是在途的**——连接一断就没了。
 * 落盘的会话事件不含运行标识，而且不该含：一个会话里可以跑很多次运行，把它写进
 * 会话事实等于把两个层级的东西搅在一起。于是"这次运行是哪个会话"这条事实，
 * 在进程退出的一刻就彻底消失了。
 *
 * 结果是每个宿主都被迫自建一份索引，且互不相通：命令行记一份、后端适配器记一份，
 * 两边的键格式、存放位置、清理策略各不相同，谁也读不了谁的。这不是宿主的偏好问题，
 * 是库少了一块。
 *
 * ## 为什么挂在**进程层**（根是 AGENT_HOME），而不是工作区层
 *
 * 判据只有一条，且是决定性的：**查询的入参只有运行标识**。工作区级索引要求查询者
 * 先说出用户与工作区才找得到那份索引——而那正是他要问的答案，逻辑成环。
 * 这与 `EventStore` 是工作区级并不矛盾：事件流的根是 `<workspace>/sessions`，
 * 查它的人本来就已经站在某个工作区里了。
 *
 * 换个说法，同样是组合根那条判据「换一个工作区要不要换它」：运行索引跨工作区，
 * 换工作区不换它，因此它和 `DocStore` / `BlobStore` 同属进程层。
 *
 * 注意"进程级"说的是**接缝的装配层**，不是数据的存活期：索引落在盘上，
 * 跨进程存活；本模块不持有任何进程内状态，每次查询都读一次盘。多实例部署下
 * 因此不存在"各进程各有一份内存表"这种分叉。
 *
 * ## 为什么走 `DocStore`
 *
 * 它恰好就是 `DocStore` 那一面要建模的东西：**可变的具名小文档**，名字固定
 * （运行标识）、内容会变（同一次运行可能被重新登记）、写入必须整体可见。
 * 另起一条落盘路径则会当场作废 design D4（运行时任何地方不得直接写 AGENT_HOME），
 * 且第一个换存储后端的部署就会发现有一份文件凭空留在了本地盘上。
 */
import type { DocKey, DocStore } from './types.js';
import { StoreError } from './types.js';

/**
 * 索引在文档命名空间里的前缀。
 *
 * 它是 AGENT_HOME 下的一个顶层命名空间，**不挂在 `users/<uid>/` 之下**——
 * 挂进去就得先知道用户是谁，而用户正是要查的东西之一。
 * 这与对象库 `blobs/` 的处境相同：内容寻址的对象也没有"属于哪个会话"的位置感。
 */
export const RUN_INDEX_PREFIX = 'runs';

/** 一次运行的落点。四个标识加一个起跑时刻，够定位到会话日志里的那一段。 */
export interface RunLocation {
  readonly runId: string;
  readonly userId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  /** 起跑时刻，epoch 毫秒。用来在同一会话的多次运行之间排序。 */
  readonly startedAt: number;
}

/**
 * 运行索引。
 *
 * `lookup` 的三种结局是刻意分开的：
 *  - **查得到** → 落点；
 *  - **没有这一条** → `null`。"这次运行已经被清理了"是正常状态，不是故障，
 *    因此不抛异常，也不必让每个调用方 try/catch；
 *  - **有这一条但内容坏了** → 抛 `StoreError`。把损坏伪装成"不存在"，
 *    会把一次数据事故变成一场对着并不存在的 bug 的搜捕。
 */
export interface RunIndex {
  /** 登记一次运行。同一运行标识重复登记以最后一次为准（后写胜，同 `DocStore`）。 */
  register(location: RunLocation): Promise<void>;
  /** 按运行标识查回落点；没有这一条时返回 `null`。 */
  lookup(runId: string): Promise<RunLocation | null>;
}

/**
 * 索引只需要读和写 —— 端口按消费者的需要裁剪，而不是把整套 `DocStore` 拖进来
 * （与 `scope/workspace.ts` 的 `ScopeDocStore` 同一条理由）。
 */
export type RunIndexDocStore = Pick<DocStore, 'read' | 'write'>;

const UNSAFE_RUN_IDS = new Set(['', '.', '..']);

/**
 * 运行标识能否安全地当作文档键的一段。
 *
 * 校验发生在**碰文件系统之前**：运行标识常常来自命令行参数或 HTTP 路径，
 * 一个没被拦住的 `..` 就能把"读一份索引"变成"读任意文件"。
 */
export function isIndexableRunId(value: unknown): value is string {
  if (typeof value !== 'string' || UNSAFE_RUN_IDS.has(value)) {
    return false;
  }
  if (value.includes('\0') || value.includes('/') || value.includes('\\')) {
    return false;
  }
  return value.trim() === value;
}

/** 索引条目的文档键。运行标识非法时抛错，绝不返回一个"差不多"的键。 */
export function runIndexKey(runId: string): DocKey {
  if (!isIndexableRunId(runId)) {
    throw new StoreError(
      'INVALID_DOC_KEY',
      `运行标识不能当作文档键（不得为空、'.'、'..'，不得含路径分隔符、NUL 或首尾空白），收到：${String(runId)}`,
    );
  }
  return `${RUN_INDEX_PREFIX}/${runId}.json`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function corrupt(runId: string, reason: string): StoreError {
  return new StoreError(
    'CORRUPT_DOC',
    `运行索引条目 ${runIndexKey(runId)} 已损坏（${reason}）——这不是"查不到"，是这一条本身坏了。`,
  );
}

function readString(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * 解析一条索引。**未知字段一律忽略**（与协议同一条前向兼容规则：将来多写一个字段，
 * 今天的读者照样读得懂），必需字段缺失则判为损坏。
 */
function parseLocation(runId: string, raw: string): RunLocation {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (cause) {
    throw corrupt(runId, `不是合法 JSON：${(cause as Error).message}`);
  }
  if (!isRecord(data)) {
    throw corrupt(runId, '顶层不是对象');
  }
  const userId = readString(data, 'userId');
  const workspaceId = readString(data, 'workspaceId');
  const sessionId = readString(data, 'sessionId');
  if (userId === null || workspaceId === null || sessionId === null) {
    throw corrupt(runId, '缺少 userId / workspaceId / sessionId 之一');
  }
  const startedAt = data['startedAt'];
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) {
    throw corrupt(runId, 'startedAt 不是有限数值');
  }
  return { runId, userId, workspaceId, sessionId, startedAt };
}

/**
 * 落点在写入之前就要完整：写进去一条读回来必然损坏的记录，等于把错误推迟到
 * 最不该出错的时刻（导现场的时候）才炸。
 */
function assertComplete(location: RunLocation): void {
  const blanks = (['userId', 'workspaceId', 'sessionId'] as const).filter(
    (key) => typeof location[key] !== 'string' || location[key] === '',
  );
  if (blanks.length > 0) {
    throw new StoreError(
      'INVALID_ARGUMENT',
      `登记运行 ${location.runId} 缺少落点字段：${blanks.join(' / ')}。`,
    );
  }
  if (typeof location.startedAt !== 'number' || !Number.isFinite(location.startedAt)) {
    throw new StoreError(
      'INVALID_ARGUMENT',
      `登记运行 ${location.runId} 的起跑时刻必须是有限数值，收到：${String(location.startedAt)}`,
    );
  }
}

/** 在一个具名文档面之上建立运行索引。装配由组合根完成，本函数不认识任何后端。 */
export function createRunIndex(docs: RunIndexDocStore): RunIndex {
  return {
    async register(location: RunLocation): Promise<void> {
      const key = runIndexKey(location.runId);
      assertComplete(location);
      const record: RunLocation = {
        runId: location.runId,
        userId: location.userId,
        workspaceId: location.workspaceId,
        sessionId: location.sessionId,
        startedAt: location.startedAt,
      };
      await docs.write(key, `${JSON.stringify(record)}\n`);
    },

    async lookup(runId: string): Promise<RunLocation | null> {
      // 非法的运行标识就是"没有这一条"：查询入参多半来自命令行，
      // 为一个打错的标识抛异常没有意义。写入侧则相反——那是在造一条坏记录。
      if (!isIndexableRunId(runId)) {
        return null;
      }
      const raw = await docs.read(runIndexKey(runId));
      return raw === null ? null : parseLocation(runId, raw);
    },
  };
}
