/**
 * 存储接缝的接口定义（实现见 `./local/`）。
 *
 * **为什么按分片设计**：对象存储的追加语义不统一——S3 没有 append；OSS/OBS 有
 * AppendObject，但追加对象本身带一堆限制（不能被复制、大小上限、与分块上传互斥）。
 * 最小公分母是**分片**：写满一片就换一片，只做整对象写入。
 * 若把接口写成 `appendLine(path, line)`，换成对象存储时每写一行都要
 * read-modify-write 整个对象，接口直接作废——所以分片必须体现在接口里，而不是
 * 藏在某个实现内部。本地实现走真 append（阈值缺省无限，退化成单文件），
 * 对象存储实现按分片滚动，**两者共用同一套接口**。
 *
 * 这里是 `ctx.store`（AGENT_HOME 持久化），**不是** `ctx.workspaceFs`（agent 可见的
 * 工作区文件）。前者只需要 append / 按前缀 list / 读整段，因此可以换对象存储；
 * 后者需要随机读写、exec 位、rename 原子性，换不了。两者语义不同，不要混用。
 */

/**
 * 事件流的标识。典型取值是会话 id，但 store 只把它当作**不透明的键**：
 * store 不认识"会话"，也不该认识。
 */
export type StreamId = string;

/**
 * 存储层给记录盖上的序号信封。
 *
 * 序号属于**存储**而非载荷：谁写入谁定序，载荷类型因此不必为存储让出一个字段，
 * store 也不必知道载荷长什么样。
 */
export interface StoredRecord<T> {
  /** 流内从 1 开始严格递增，无空洞。 */
  readonly seq: number;
  readonly value: T;
}

/**
 * 一次追加占用的序号闭区间 `[from, to]`。
 *
 * 空追加返回 `from = 上次末尾 + 1`、`to = from - 1`（空区间），
 * 而不是抛错——"没有要写的东西"是合法的调用，不是异常。
 */
export interface AppendResult {
  readonly from: number;
  readonly to: number;
}

/** 一个分片的元信息。跨分片读取的连续性由 store 负责，调用方不必自己拼。 */
export interface SegmentInfo {
  /** 分片在流内的序号，从 0 开始。 */
  readonly index: number;
  /** 分片标识。同一流内字典序与写入顺序一致（对象存储按前缀 list 时才不会乱序）。 */
  readonly id: string;
  /** 首条记录的 seq。 */
  readonly fromSeq: number;
  /** 末条记录的 seq。 */
  readonly toSeq: number;
  readonly count: number;
  readonly bytes: number;
}

/**
 * 分片式事件存储。
 *
 * 泛型 `T` 是记录载荷。**store 不约束载荷类型**，只要求可 JSON 序列化——
 * 这一条在运行时校验，不在类型上强加 `T extends JsonValue` 约束：
 * 后者会把 `interface` 声明的载荷全部挡在门外（interface 不满足索引签名），
 * 逼调用方为了过类型而改写自己的领域类型，得不偿失。
 *
 * 之所以不 import 会话事件类型：会话日志模块反过来要用 store 落盘，
 * 直接依赖就成环；而 store 对载荷的实际需求只有"能序列化"这一条。
 */
export interface BoundedReadOptions {
  /** 包括索引校验和记录读取；实现可以保守拒绝，不能先无界读取再截断。 */
  readonly maxBytes: number;
  readonly signal?: AbortSignal;
}

export interface EventStore<T = unknown> {
  /** 追加一批记录，返回它们占用的序号区间。 */
  append(stream: StreamId, records: readonly T[]): Promise<AppendResult>;
  /**
   * 仅当流尾仍等于 `expectedTail` 时追加。比较与写入必须在同一流锁内完成；
   * 不匹配时抛 `WRITE_CONFLICT`。两阶段会话事实的恢复依赖此能力，
   * 因此不支持它的后端不得承载该写入路径。
   */
  appendIfTail?(
    stream: StreamId,
    expectedTail: number,
    records: readonly T[],
  ): Promise<AppendResult>;
  /**
   * 把同一条流上「条件追加 → 追加后的副作用」包进跨实例、跨进程的发布租约。
   *
   * 这不是另一种写入 API：`task` 仍通过 `appendIfTail` 落盘。租约只把写入之后的
   * 发布也纳入同一条流的临界区，防止两个 `SessionLog` 各自完成 CAS 后按反序派发。
   * 不支持该能力的后端不得承载会话日志写入。
   */
  withStreamPublicationLease?<R>(stream: StreamId, task: () => Promise<R>): Promise<R>;
  /** 读取 `fromSeq` **之后**的记录（缺省 0 即从头读），跨分片连续、无缺口、无重复。 */
  read(stream: StreamId, fromSeq?: number): AsyncIterable<StoredRecord<T>>;
  /** 可选的只读有界读取；不修复源文件，超限以READ_LIMIT_EXCEEDED拒绝。 */
  readBounded?(stream: StreamId, options: BoundedReadOptions): AsyncIterable<StoredRecord<T>>;
  /** 列出全部分片，按 index 升序。空流返回空数组。 */
  segments(stream: StreamId): Promise<readonly SegmentInfo[]>;
  /** 流内已写入的最大序号；空流为 0。断线续传与恢复用它定位。 */
  lastSeq(stream: StreamId): Promise<number>;
  /**
   * **可选能力**：整条流从盘上拿掉。
   *
   * 只追加的面本来不需要删；本地盘实现可以 rm 流目录，WORM / 对象存储的不可变日志
   * 根本不该有它。缺省当「没有」处理，调用方自己决定降级（写墓碑、拒绝删除）。
   * 本就不存在时幂等成功。
   */
  drop?(stream: StreamId): Promise<void>;
}

/**
 * 二进制对象的定位符。
 *
 * **不透明**：调用方不得解析它，更不得从中推导出存放路径。它会随事件流出到
 * 模型侧与界面侧，一旦被当成路径使用，换存储后端就会连带打穿一片调用方。
 */
export type BlobLocator = string;

export interface BlobRef {
  readonly locator: BlobLocator;
  readonly bytes: number;
}

/** 枚举结果：比 `BlobRef` 多一个写入时刻，索引重建靠它恢复「时间」这一维。 */
export interface BlobEntry extends BlobRef {
  /** 对象首次写入的 epoch 毫秒。内容寻址下重复写入不改变它。 */
  readonly createdAt: number;
}

/** 二进制存取接缝：工具的超大输出与附件走这里，不进模型上下文。 */
export interface BlobStore {
  /** 写入字节，返回不透明定位符。 */
  put(content: Uint8Array): Promise<BlobRef>;
  /** 按定位符回读，逐字节一致。对象不存在时抛 `BLOB_NOT_FOUND`。 */
  get(locator: BlobLocator): Promise<Uint8Array>;
  /** 可选的范围读取：只分配所请求的字节数，返回对象总长度供调用方判断末块。 */
  getRange?(
    locator: BlobLocator,
    offset: number,
    length: number,
  ): Promise<{ readonly bytes: Uint8Array; readonly totalBytes: number }>;
  /** 查询对象是否存在及其大小；不存在返回 `undefined`。 */
  stat(locator: BlobLocator): Promise<BlobRef | undefined>;
  /**
   * **可选能力**：枚举全部对象。
   *
   * 之所以是可选而不是必备：本地盘遍历一遍目录就有答案，对象存储的全量 list
   * 却是一次分页、按前缀、可能耗时数分钟的操作，把它写成必备会逼每个实现
   * 硬凑一个自己根本不该提供的方法。消费者（索引重建）拿不到它时应当明说
   * 「本后端无法枚举」，而不是假装没有对象。
   */
  list?(): Promise<readonly BlobEntry[]>;
  /**
   * **可选能力**：删除对象。理由同 `list`——保留策略需要它，而只读镜像一类的
   * 后端根本不该有它。本就不存在时返回 `false`（幂等）。
   *
   * **调用方必须自己保证没有别的引用还指着它**：内容寻址天然去重，
   * 同一个定位符可能被多条产物记录共用，删早了就是把别人的东西删了。
   */
  delete?(locator: BlobLocator): Promise<boolean>;
}

/**
 * 具名文档的键。
 *
 * 对调用方**不透明**：它回答的是「这份文档叫什么」，不是「它躺在哪个文件里」。
 * 允许用 `/` 表达层级，但每一段都必须是安全段（非空、不是 `.` / `..`、不含 NUL）。
 * 本地实现把它映射成根目录下的相对路径，对象存储实现会把它映射成对象 key——
 * 映射规则属于实现，实现自己负责保证结果不越出自己的根。
 */
export type DocKey = string;

/**
 * 存储的第三个面：**可变的具名小文档**（`workspace.json`、`profile.json` 这一类）。
 *
 * 另外两个面都不建模它，且不是疏漏而是语义使然：
 *  - `EventStore` 只追加，改不了已经写进去的内容；
 *  - `BlobStore` 内容寻址，键随内容变化，「名字固定、内容会变」的东西在它那里
 *    根本没有稳定的名字。
 *
 * 少了这一面，配置类文件就只能绕过接缝直接落盘，design D4（运行时任何地方不得
 * 直接写 AGENT_HOME）当场失效。
 *
 * **写入必须原子**：读者要么看到旧的完整内容，要么看到新的完整内容，绝不会看到
 * 半截。配置损坏比日志损坏致命——日志坏一行还能截断续写，`workspace.json`
 * 坏一半就是整个工作区打不开。
 *
 * **单次写入的并发语义：后写胜（last-write-wins）**，且每次写入整体可见、互不交织。
 * 不做乐观并发（CAS）的理由有三：
 *  1. 版本令牌的形态各后端不一（本地盘没有天然 etag，mtime 精度不足且可被回拨），
 *     写进接口会逼每个实现伪造一个，伪造出来的令牌比没有更危险；
 *  2. 并非所有后端都能提供跨进程互斥；需要读改写的调用方必须使用可选的
 *     `runExclusive`，并在能力缺席时明确承担单写者部署约束；
 *  3. 丢更新与写坏文件不是一个量级：前者靠单写者约定即可避免，后者不可恢复。
 */
export interface DocStore {
  /**
   * 读取文档；不存在返回 `null`——「没有」是正常状态，不是异常。
   *
   * **开头的 BOM 不算内容**，实现必须剥掉它（`./text.ts` 的 `stripBom`）。这一条写在
   * 接缝的契约上而不是某一个实现的注释里，是因为它的失效形态与它要修的那个 bug 一模
   * 一样：Windows 上写文本的默认路径几乎都加 BOM，而这个面的消费者读出来第一件事
   * 就是 `JSON.parse`——一份内容完全正确的配置会因此被判为损坏、存档、然后按"还没
   * 配过"启动。换一个后端（对象存储、测试替身、宿主的包装）而不知道这条，它会原样
   * 复现同一个故障。
   */
  read(key: DocKey): Promise<string | null>;
  /** 原子写入（整体可见）。父目录不存在时自动创建。 */
  write(key: DocKey, contents: string): Promise<void>;
  exists(key: DocKey): Promise<boolean>;
  /** 删除文档；本就不存在时返回 `false` 而不抛错（幂等）。 */
  delete(key: DocKey): Promise<boolean>;
  /**
   * **可选能力**：对同一文档执行跨实例、跨进程的排他临界区。
   *
   * 本地盘实现使用可恢复的文件租约；对象存储可映射到条件写或分布式锁。不提供时，
   * 上层只能在本进程内排队，因此不得把同一文档交给多个进程同时读改写。
   */
  runExclusive?<T>(key: DocKey, task: () => Promise<T>): Promise<T>;
  /**
   * 枚举 `prefix` **命名空间**下的文档键。缺省（或空串）为根命名空间。
   *
   * 四条语义，都不是随手定的：
   *
   *  - **前缀是命名空间，不是字符串前缀**：`list('experts')` 给出 `experts/*`，
   *    但不会带出 `experts-archive/old.json`。键的层级由 `/` 表达，按字符串前缀匹配
   *    会让相邻命名空间互相渗透，而"渗透"在配置枚举上等于越权读。
   *  - **递归**，且**只返回文档、不返回目录**：目录是本地实现的产物，对象存储里
   *    根本不存在。非递归就得凭空造出"公共前缀"这种伪条目，两种后端的返回形态
   *    立刻分叉。代价是枚举大命名空间偏贵——`DocStore` 是小文档面，调用方自负。
   *  - **返回完整键**（可直接回传给 `read`），不是相对名：键是不透明的，
   *    要求调用方自己拼 `prefix + '/' + name` 等于逼它解析不该解析的东西。
   *    键一律以 `/` 分隔，与传入形态无关（本地实现的绝对路径形态会被归一）。
   *  - **前缀不存在返回空数组**，与 `read` 返回 `null` 同构——"没有"是正常状态。
   *    前缀恰好是一份文档时同样返回空数组：那是一份文档，不是一个命名空间。
   *
   * 越界前缀（`..`、空段、NUL）在任何文件系统访问之前拒绝，与其余方法同一套校验。
   *
   * **顺序**：字典序升序。目录顺序在各文件系统上并不一致，不排序会让调用方
   * 偶发地依赖上一次的巧合。
   */
  list(prefix?: DocKey): Promise<readonly DocKey[]>;
  /**
   * **可选能力**：一份文档的元信息；不存在时 `undefined`（与 `read` 返回 `null` 同构）。
   *
   * 之所以是可选而不是必备：本地盘一次 `stat` 就有答案，而"写入时刻"在别的后端
   * 未必答得上来（WORM 归档、只给 etag 的对象存储）。写成必备会逼它们编一个，
   * 而编出来的时刻比没有更危险——调用方会拿它当真去排序。
   *
   * **它是「这份文档什么时候来的」唯一的来源。** 缺了它，按时间排的清单只能退回
   * 名字的字典序；而会话目录的名字是随机 uuid，字典序与时间毫无关系——用户看到的
   * 就是「归档一条之后，刚建的任务掉到列表最下面」。
   */
  stat?(key: DocKey): Promise<DocInfo | undefined>;
}

/** 一份文档的元信息。`DocStore.stat` 的返回形态。 */
export interface DocInfo {
  readonly bytes: number;
  /**
   * 首次写入时刻（epoch 毫秒）。
   *
   * **文件系统答不出创建时刻时退回最后修改时刻**（Linux 的部分文件系统就是如此，
   * Node 在那里给出的 `birthtime` 是 0 或等于 ctime）。这个退化是刻意的：
   * 「大致的时间」仍然排得出先后，而 0 会把这份文档钉死在时间轴的开头。
   */
  readonly createdAt: number;
  /** 最后一次写入时刻（epoch 毫秒）。 */
  readonly modifiedAt: number;
}

export type StoreErrorCode =
  /** 流 id 非法（空、超长、含路径分隔符等）。 */
  | 'INVALID_STREAM_ID'
  /** 有界读取将超过调用方允许的源字节总量。 */
  | 'READ_LIMIT_EXCEEDED'
  /** 文档键非法（空、含 `..` / `.` / NUL，或绝对路径落在根之外）。 */
  | 'INVALID_DOC_KEY'
  /** 定位符格式非法——先于任何文件系统访问拒绝，避免被当成相对路径解析。 */
  | 'INVALID_LOCATOR'
  /** 记录无法 JSON 序列化。 */
  | 'NOT_SERIALIZABLE'
  /** 分片内容损坏（半截行、非法 JSON、缺 seq）。 */
  | 'CORRUPT_SEGMENT'
  /**
   * 具名文档存在但内容损坏（非法 JSON、必需字段缺失）。
   *
   * 与"文档不存在"分成两码事是刻意的：后者返回 `null`（正常状态），
   * 前者抛错。把损坏伪装成不存在，会把一次数据事故变成一场对着并不存在的 bug 的搜捕。
   */
  | 'CORRUPT_DOC'
  /** 定位符格式合法但对象不存在。 */
  | 'BLOB_NOT_FOUND'
  /** 不可变对象在一次范围读取过程中发生变化。 */
  | 'BLOB_CHANGED'
  /** 文档的排他写临界区在等待期限内未能取得。 */
  | 'WRITE_CONFLICT'
  /** 调用参数越界（如非正的截断阈值）。 */
  | 'INVALID_ARGUMENT';

/** 存储层的统一错误。带 `code` 便于调用方分流，不必去匹配错误文案。 */
export class StoreError extends Error {
  readonly code: StoreErrorCode;

  constructor(code: StoreErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StoreError';
    this.code = code;
  }
}
