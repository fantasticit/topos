/**
 * 记忆的落点：**两个目录、两段寿命**。
 *
 * 用户级落 `<home>/users/<uid>/memory/*.jsonl`、工作区级落 `<ws>/memory/*.jsonl`
 * （design §2 的布局里只有这两个地方）；会话级与运行级只活在本 store 实例的生命周期里，
 * 一个字节都不进长期存储——它们的生存期就是那个作用域本身，落盘只会制造一批
 * 没人会去清理的垃圾（裁决见 `topos-memory-plugins/proposal.md`）。
 *
 * 五条形状上的决定，都不是随手定的：
 *
 * 1. **走 `DocStore` 而不是 `EventStore`**。两个理由，各自都足够：
 *    其一，记忆文件必须是**人能读、能改**的（spec 明写），而事件流的落盘形态是
 *    `{"seq":n,"value":…}` 信封——手工加一行就得同时替存储维护它的定序，
 *    而一行 seq 写错与一次真损坏在字节上无法区分；
 *    其二，删除必须是**物理删**：spec 说"用户手工编辑文件"与调用 `remove` 是
 *    两条等价路径，谁都不是特权路径。只追加的流只能写墓碑，于是用户删掉原始那行之后
 *    盘上会留一条指向虚空的墓碑，两条路径当场不等价。
 *    记忆本来就是 design §8 说的"可变的具名小文档"（几百条规模），正是 `DocStore` 的领域。
 *
 * 2. **`scope` 不写进文件**。文件所在的目录**就是**作用域，再往每行里写一份等于同一个
 *    事实有两个真相来源，而两个真相来源必然带来一个没有好答案的冲突形态
 *    （用户文件里躺着一行标着 workspace 的记录，该信谁？）。不写，则用户把一行从一个
 *    文件拷到另一个文件就直接生效。
 *
 * 3. **没有 id 的一行按人手写的处理**：给它一枚不含正文的临时标识，来源记为 `user`。
 *    标识是「文件名 + 行号 + 原文」的 SHA-256 摘要：跨重启稳定，但任一项变化都会失效，
 *    过期编辑不会命中当前位置的另一条记录。首次更新时换成正式标识，旧正文不会借临时
 *    标识留在盘上。反过来要求用户自己发明一个不重复的 id，"可手工修改"就成了空话。
 *
 * 4. **坏记录显式报错，不静默跳过**。静默跳过会让一次数据事故表现为"记忆莫名其妙
 *    少了几条"，而那没人能靠读日志发现。**空行除外**：这个文件的写者包括人，
 *    连按两下回车不是数据事故（`EventStore` 的分片没有人手写者，故那边空行按损坏处理，
 *    两处规矩不同是写者不同，不是规格漂移）。
 *
 * 5. **零外部依赖**：本模块只认识 `DocStore` 接缝与自己的类型，不 import 任何 `node:`
 *    内置，也不引第三方。外部记忆服务作为可选提供方接在同一接缝之后，不做默认依赖。
 */
import type { DocKey, DocStore } from '@topos/core';

import {
  MemoryError,
  PERSISTENT_MEMORY_SCOPES,
  type MemoryRecord,
  type MemoryScope,
  type MemoryStore,
  type PersistentMemoryScope,
} from './types.js';

/**
 * 四级作用域。
 *
 * `MemoryScope` 现已是**四级**（P8 把 `run` 补进 `src/session/types.ts` 的枚举——
 * 本模块与检索模块两个实施者各自独立撞到那处缺口后补齐的）。这个别名因此已与
 * `MemoryScope` 等价，保留它只为不改动本文件其余引用；新代码直接用 `MemoryScope`。
 */
export type MemoryStoreScope = MemoryScope;

/** 只活在作用域生命周期里的两级。 */
export type EphemeralMemoryScope = 'session' | 'run';

export const MEMORY_STORE_SCOPES: readonly MemoryStoreScope[] = [
  'user',
  'workspace',
  'session',
  'run',
];

/**
 * 长期落盘的两级取自契约里的 `PERSISTENT_MEMORY_SCOPES`，不在这里另抄一份名单：
 * 抄一份就有两份，而两份迟早会分叉。
 */
function isPersistent(scope: MemoryStoreScope): boolean {
  return PERSISTENT_MEMORY_SCOPES.includes(scope as PersistentMemoryScope);
}

function isEphemeral(scope: MemoryStoreScope): boolean {
  return MEMORY_STORE_SCOPES.includes(scope) && !isPersistent(scope);
}

/** 写入落哪个文件。同一目录下的其余 `*.jsonl` 照样读——用户可以自己分文件。 */
export const DEFAULT_MEMORY_FILE = 'memory.jsonl';

const MEMORY_FILE_SUFFIX = '.jsonl';

/** 一条记忆去掉作用域之后的部分：**落盘的就是它**（作用域由目录承载）。 */
type BareRecord = Omit<MemoryRecord, 'scope'>;

export type ScopedMemoryRecord<S extends MemoryStoreScope = MemoryStoreScope> = BareRecord & {
  readonly scope: S;
};

/**
 * 本模块要的存储面：读、写、按命名空间枚举。
 *
 * 刻意不要整个 `DocStore`：`delete` 用不上（删一条记忆是删文件里的**一行**，
 * 不是删整个文件），而任何一个多余的方法都会变成将来换实现时的额外负担。
 */
export type MemoryDocStore = Pick<DocStore, 'read' | 'write' | 'list'>;

export interface MemoryStoreOptions {
  readonly docs: MemoryDocStore;
  /**
   * 本会话所属的工作区。**除用户级之外的一切作用域都以它为命名空间**，
   * 也是跨工作区读取判定的唯一依据。
   */
  readonly workspaceId: string;
  /** 用户级记忆目录（`<home>/users/<uid>/memory`）。 */
  readonly userMemoryDir: DocKey;
  /**
   * **本工作区**的记忆目录（`<ws>/memory`）。
   *
   * 刻意是一个定值而不是「按 id 求目录」的函数：本 store 因此在结构上就寻址不到
   * 别的工作区的记忆，跨工作区读取被拒不只靠那一句判定兜着。
   */
  readonly workspaceMemoryDir: DocKey;
  readonly fileName?: string | undefined;
  readonly now?: (() => number) | undefined;
  readonly newId?: (() => string) | undefined;
}

/**
 * 四级作用域的记忆接缝。**它是一个 `MemoryStore`**（多出来的只有 `'run'` 与两个可选参数）。
 */
export interface FourScopeMemoryStore extends MemoryStore {
  write<S extends MemoryStoreScope>(
    record: Omit<ScopedMemoryRecord<S>, 'id'> & { readonly id?: string },
  ): Promise<ScopedMemoryRecord<S>>;
  /**
   * 读某个作用域的全部记录。
   *
   * `workspaceId` 是**限定**而不是切换：给的不是本会话所在的工作区就直接拒
   * （`scope-forbidden`），因为"读到别人工作区的记忆"在配置枚举上等同于越权读。
   * 用户级不受此限——它根本不以工作区为命名空间。
   */
  list<S extends MemoryStoreScope>(
    scope: S,
    workspaceId?: string,
  ): Promise<readonly ScopedMemoryRecord<S>[]>;
  update<S extends MemoryStoreScope>(
    scope: S,
    id: string,
    record: Omit<ScopedMemoryRecord<S>, 'id' | 'scope'>,
    workspaceId?: string,
  ): Promise<ScopedMemoryRecord<S> | null>;
  remove(scope: MemoryStoreScope, id: string, workspaceId?: string): Promise<boolean>;
  /** 作用域结束时清掉它的记忆。由持有该作用域的一方调用（生命周期挂在作用域上）。 */
  forgetEphemeral(scope: EphemeralMemoryScope): void;
}

/** 造一个错。两条路径（读盘 / 写入）只有码不同，校验规则必须是同一份。 */
type Fail = (reason: string, cause?: unknown) => MemoryError;

function readText(value: unknown, fail: Fail): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw fail('正文缺失（text 必须是非空字符串）');
  }
  return value;
}

function readId(value: unknown, fail: Fail): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw fail('标识非法（id 必须是非空字符串）');
  }
  return value;
}

function readTags(value: unknown, fail: Fail): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string' || tag.trim() === '')) {
    throw fail('标签非法（tags 必须是非空字符串的数组）');
  }
  return value as readonly string[];
}

function readSource(value: unknown, fail: Fail): 'model' | 'user' | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value !== 'model' && value !== 'user') {
    throw fail("来源非法（source 只能是 'model' 或 'user'）");
  }
  return value;
}

function readAt(value: unknown, fail: Fail): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw fail('时间非法（at 必须是有限数字）');
  }
  return value;
}

interface RecordFields {
  readonly id: string;
  readonly text: string;
  readonly tags: readonly string[] | undefined;
  readonly source: 'model' | 'user' | undefined;
  readonly at: number | undefined;
}

/** 字段顺序即落盘顺序：`id` / `text` 在前，人一眼就能看到要看的东西。 */
function buildRecord(fields: RecordFields): BareRecord {
  return {
    id: fields.id,
    text: fields.text,
    ...(fields.tags === undefined ? {} : { tags: fields.tags }),
    ...(fields.source === undefined ? {} : { source: fields.source }),
    ...(fields.at === undefined ? {} : { at: fields.at }),
  };
}

function attach<S extends MemoryStoreScope>(scope: S, record: BareRecord): ScopedMemoryRecord<S> {
  // 每次读都新造对象：交出去的不是内部状态，读的一方改它改不动记忆。
  return { ...record, scope };
}

/** 一条落盘记录连同它的位置。行号是删除时做外科手术的依据，也是报错要说清的东西。 */
interface StoredMemory {
  readonly record: BareRecord;
  readonly key: DocKey;
  readonly line: number;
  /** 只有人手写入、尚无正式 id 的记录才有；成功更新后随旧正文一起丢弃。 */
  readonly manualSignature?: string | undefined;
}

interface LoadedDoc {
  readonly key: DocKey;
  /** 原文。删除时按行剪掉一条，其余**逐字节保留**——用户的排版不该被一次删除抹平。 */
  readonly text: string;
  readonly records: readonly StoredMemory[];
}

interface ManualIdentity {
  readonly id: string;
  readonly signature: string;
}

type ManualIdentityOf = (key: DocKey, line: number, raw: string) => Promise<ManualIdentity>;

function hexOf(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function manualIdentityFor(key: DocKey, line: number, raw: string): Promise<ManualIdentity> {
  const signature = JSON.stringify([key, line, raw]);
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(signature),
  );
  return { id: `manual-sha256-${hexOf(new Uint8Array(digest))}`, signature };
}

/**
 * 解析一份记忆文件。
 *
 * 空行跳过（人手编辑的产物），其余任何解不出来的行一律报 `corrupt-record`，
 * 且报错必须说得出**哪个文件第几行**——否则"记忆坏了"这句话没法处置。
 */
async function parseDoc(
  key: DocKey,
  text: string,
  manualIdentityOf: ManualIdentityOf,
): Promise<StoredMemory[]> {
  const out: StoredMemory[] = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const raw = (lines[index] ?? '').trim();
    if (raw === '') {
      continue;
    }
    const line = index + 1;
    const fail: Fail = (reason, cause) =>
      new MemoryError('corrupt-record', `记忆文件 ${key} 第 ${line} 行${reason}。`, { cause });
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (cause) {
      throw fail('不是合法的 JSON', cause);
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw fail('不是一个 JSON 对象');
    }
    const fields = value as Record<string, unknown>;
    const id = readId(fields.id, fail);
    const manual = id === undefined ? await manualIdentityOf(key, line, raw) : undefined;
    const record = buildRecord({
      // 没有 id 的一行必定是人手加的：临时标识不含正文，但在协调表里精确绑定当前位置。
      id: id ?? manual?.id ?? '',
      text: readText(fields.text, fail),
      tags: readTags(fields.tags, fail),
      source: readSource(fields.source, fail) ?? (id === undefined ? 'user' : undefined),
      at: readAt(fields.at, fail),
    });
    out.push({
      record,
      key,
      line,
      ...(manual === undefined ? {} : { manualSignature: manual.signature }),
    });
  }
  return out;
}

/** 作用域校验 + 跨工作区判定。返回落盘目录；短寿命的两级返回 `undefined`。 */
function resolveDir(
  options: MemoryStoreOptions,
  scope: MemoryStoreScope,
  workspaceId: string | undefined,
): DocKey | undefined {
  if (!MEMORY_STORE_SCOPES.includes(scope)) {
    throw new MemoryError(
      'invalid-input',
      `未知的记忆作用域 ${JSON.stringify(scope)}；只有 ${MEMORY_STORE_SCOPES.join(' / ')}。`,
    );
  }
  if (scope === 'user') {
    // 用户级不以工作区为命名空间：它跨工作区可见，这正是与下一条判定的对照。
    return options.userMemoryDir;
  }
  if (workspaceId !== undefined && workspaceId !== options.workspaceId) {
    throw new MemoryError(
      'scope-forbidden',
      `本会话在工作区 ${options.workspaceId} 里，读不到工作区 ${workspaceId} 的 ${scope} 级记忆——` +
        '工作区是记忆的命名空间边界，跨过去等同于越权读。',
    );
  }
  return isPersistent(scope) ? options.workspaceMemoryDir : undefined;
}

async function loadDocs(docs: MemoryDocStore, dir: DocKey): Promise<LoadedDoc[]> {
  const keys = (await docs.list(dir)).filter((key) => key.endsWith(MEMORY_FILE_SUFFIX));
  const loaded: LoadedDoc[] = [];
  const seen = new Map<string, DocKey>();
  for (const key of keys) {
    const text = await docs.read(key);
    if (text === null) {
      // 枚举之后、读取之前被删掉：不是损坏，是"这里没有文档"。
      continue;
    }
    const records = await parseDoc(key, text, manualIdentityFor);
    for (const item of records) {
      const previous = seen.get(item.record.id);
      if (previous !== undefined) {
        throw new MemoryError(
          'corrupt-record',
          `记忆标识 ${item.record.id} 重复出现（${previous}，以及 ${key} 第 ${item.line} 行）——` +
            '重复标识会让删除与更新变成猜谜。',
        );
      }
      seen.set(item.record.id, key);
    }
    loaded.push({ key, text, records });
  }
  return loaded;
}

/** 追加一条。标识撞了就拒绝：覆盖是一次无声的删除，而记忆的删除必须是显式的。 */
async function appendUnique(
  docs: MemoryDocStore,
  dir: DocKey,
  fileName: string,
  record: BareRecord,
): Promise<void> {
  const loaded = await loadDocs(docs, dir);
  if (loaded.some((doc) => doc.records.some((item) => item.record.id === record.id))) {
    throw new MemoryError('invalid-input', `记忆写入被拒：标识 ${record.id} 已存在。`);
  }
  const key = `${dir}/${fileName}`;
  const existing = (await docs.read(key)) ?? '';
  // 上一行没有换行收尾就补一个：否则新记录会接在半截行后面，把一次追加变成一处损坏。
  const prefix = existing === '' || existing.endsWith('\n') ? existing : `${existing}\n`;
  await docs.write(key, `${prefix}${JSON.stringify(record)}\n`);
}

/** 物理删除，且只动那一行：与"用户手工删掉这一行"是同一件事，没有墓碑。 */
async function removeFromDocs(docs: MemoryDocStore, dir: DocKey, id: string): Promise<boolean> {
  for (const doc of await loadDocs(docs, dir)) {
    const hit = doc.records.find((item) => item.record.id === id);
    if (hit === undefined) {
      continue;
    }
    const lines = doc.text.split('\n');
    lines.splice(hit.line - 1, 1);
    await docs.write(doc.key, lines.join('\n'));
    return true;
  }
  return false;
}

/** 原位替换，且只改命中的那一行；用户在同一文件里的其余排版逐字节保留。 */
async function updateInDocs(
  docs: MemoryDocStore,
  dir: DocKey,
  id: string,
  record: BareRecord,
  newId: () => string,
): Promise<BareRecord | null> {
  const loaded = await loadDocs(docs, dir);
  for (const doc of loaded) {
    const hit = doc.records.find((item) => item.record.id === id);
    if (hit === undefined) {
      continue;
    }
    const replacement = hit.manualSignature === undefined ? record : { ...record, id: newId() };
    if (
      replacement.id !== id &&
      loaded.some((one) =>
        one.records.some((item) => item !== hit && item.record.id === replacement.id),
      )
    ) {
      throw new MemoryError('invalid-input', `记忆更新被拒：标识 ${replacement.id} 已存在。`);
    }
    const lines = doc.text.split('\n');
    lines[hit.line - 1] = JSON.stringify(replacement);
    await docs.write(doc.key, lines.join('\n'));
    return replacement;
  }
  return null;
}

function idFactory(now: () => number, supplied: (() => string) | undefined): () => string {
  if (supplied !== undefined) {
    return supplied;
  }
  // 标识只需要唯一，不需要不可预测——记忆标识不是凭证。
  const salt = Math.random().toString(36).slice(2, 8);
  let counter = 0;
  return () => {
    counter += 1;
    return `mem-${now().toString(36)}-${salt}-${counter.toString(36)}`;
  };
}

function updatedRecord(id: string, input: Omit<BareRecord, 'id'>, fail: Fail): BareRecord {
  return buildRecord({
    id: readId(id, fail) ?? id,
    text: readText(input.text, fail),
    tags: readTags(input.tags, fail),
    source: readSource(input.source, fail),
    at: readAt(input.at, fail),
  });
}

type SerialQueue = <T>(task: () => Promise<T>) => Promise<T>;

function serialQueue(): SerialQueue {
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    // 前一次失败不连坐：队列只排队，不传播失败。
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
}

/**
 * 同一个存储接缝、同一个目录共享一条队列。
 *
 * 宿主会按每次 RPC / 每个 agent 分别创建 store；若队列挂在 store 实例上，这些实例仍会
 * 同时读到同一份旧文档，再以整份文档回写，后写者就会吞掉先写者的修改。WeakMap 不延长
 * 存储接缝的生命周期；目录再分一层，则用户级与不同工作区之间互不阻塞。
 */
const persistentQueues = new WeakMap<MemoryDocStore, Map<DocKey, SerialQueue>>();

function queueFor(docs: MemoryDocStore, dir: DocKey): SerialQueue {
  let byDir = persistentQueues.get(docs);
  if (byDir === undefined) {
    byDir = new Map();
    persistentQueues.set(docs, byDir);
  }
  let queue = byDir.get(dir);
  if (queue === undefined) {
    queue = serialQueue();
    byDir.set(dir, queue);
  }
  return queue;
}

function enqueueFor<T>(docs: MemoryDocStore, dir: DocKey, task: () => Promise<T>): Promise<T> {
  return queueFor(docs, dir)(task);
}

export function createMemoryStore(options: MemoryStoreOptions): FourScopeMemoryStore {
  const { docs } = options;
  const fileName = options.fileName ?? DEFAULT_MEMORY_FILE;
  const now = options.now ?? ((): number => Date.now());
  // 不依赖 `node:crypto`（本模块零依赖）：时刻 + 实例盐 + 计数器足以唯一。
  const newId = idFactory(now, options.newId);
  const home = options.workspaceId;
  if (typeof home !== 'string' || home.trim() === '') {
    // 空的工作区标识会让"限定到别的工作区"这条判定形同虚设。
    throw new MemoryError('invalid-input', '工作区标识不能为空——它是记忆命名空间的边界。');
  }

  const ephemeral: Record<EphemeralMemoryScope, BareRecord[]> = { session: [], run: [] };

  const bucketOf = (scope: MemoryStoreScope): BareRecord[] =>
    ephemeral[scope as EphemeralMemoryScope];

  return {
    async write<S extends MemoryStoreScope>(
      input: Omit<ScopedMemoryRecord<S>, 'id'> & { readonly id?: string },
    ): Promise<ScopedMemoryRecord<S>> {
      const scope = input.scope;
      const dir = resolveDir(options, scope, undefined);
      // 写入的字段来自模型给的工具入参，类型系统挡不住，必须在运行时校验。
      const fail: Fail = (reason) => new MemoryError('invalid-input', `记忆写入被拒：${reason}。`);
      const record = buildRecord({
        id: readId(input.id, fail) ?? newId(),
        text: readText(input.text, fail),
        tags: readTags(input.tags, fail),
        source: readSource(input.source, fail),
        at: readAt(input.at, fail) ?? now(),
      });

      if (dir === undefined) {
        const bucket = bucketOf(scope);
        if (bucket.some((current) => current.id === record.id)) {
          throw fail(`标识 ${record.id} 已存在`);
        }
        bucket.push(record);
        return attach(scope, record);
      }
      // 排队：两次并发写入若各自读到同一份原文，后写的那次会把先写的顶掉。
      return enqueueFor(docs, dir, async () => {
        await appendUnique(docs, dir, fileName, record);
        return attach(scope, record);
      });
    },

    async list<S extends MemoryStoreScope>(
      scope: S,
      workspaceId?: string,
    ): Promise<readonly ScopedMemoryRecord<S>[]> {
      const dir = resolveDir(options, scope, workspaceId);
      if (dir === undefined) {
        return bucketOf(scope).map((record) => attach(scope, record));
      }
      const loaded = await loadDocs(docs, dir);
      return loaded.flatMap((doc) => doc.records.map((item) => attach(scope, item.record)));
    },

    async update<S extends MemoryStoreScope>(
      scope: S,
      id: string,
      input: Omit<ScopedMemoryRecord<S>, 'id' | 'scope'>,
      workspaceId?: string,
    ): Promise<ScopedMemoryRecord<S> | null> {
      const dir = resolveDir(options, scope, workspaceId);
      const fail: Fail = (reason) => new MemoryError('invalid-input', `记忆更新被拒：${reason}。`);
      const record = updatedRecord(id, input, fail);
      if (dir === undefined) {
        const bucket = bucketOf(scope);
        const at = bucket.findIndex((current) => current.id === id);
        if (at < 0) {
          return null;
        }
        bucket[at] = record;
        return attach(scope, record);
      }
      return enqueueFor(docs, dir, async () => {
        const replacement = await updateInDocs(docs, dir, id, record, newId);
        return replacement === null ? null : attach(scope, replacement);
      });
    },

    async remove(scope: MemoryStoreScope, id: string, workspaceId?: string): Promise<boolean> {
      const dir = resolveDir(options, scope, workspaceId);
      if (dir === undefined) {
        const bucket = bucketOf(scope);
        const at = bucket.findIndex((current) => current.id === id);
        if (at < 0) {
          return false;
        }
        bucket.splice(at, 1);
        return true;
      }
      return enqueueFor(docs, dir, () => removeFromDocs(docs, dir, id));
    },

    forgetEphemeral(scope: EphemeralMemoryScope): void {
      if (!isEphemeral(scope)) {
        throw new MemoryError(
          'invalid-input',
          `${scope} 级记忆是长期存储，不随作用域消亡；要删就显式 remove。`,
        );
      }
      ephemeral[scope].length = 0;
    },
  };
}
