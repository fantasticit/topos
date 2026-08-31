/**
 * 自动化任务的**存储层**：任务定义落用户级 `DocStore`，运行记录落 `EventStore`。
 *
 * 本模块不起进程、不调度、不管授权——它只回答四件事：有哪些任务、这一条长什么样、
 * 这次运行留下了什么、以及**这个任务的这个窗口跑过没有**。形状上的裁决全部写在
 * `./types.ts` 的文件头，这里只补三条属于实现的：
 *
 * **一、坏记录显式报错，不静默跳过。** 静默跳过会让一次数据事故表现为"我的定时任务
 * 莫名其妙少了一条"，而那没人能靠读日志发现。唯一不算坏记录的是**不叫 `.json` 的
 * 邻居**（笔记、编辑器备份）——它们从来没声称自己是任务；以及**枚举之后、读取之前
 * 被删掉**的那一份，那是"这里没有文档"，不是损坏。
 *
 * **二、跨进程互斥不由本模块保证。** `claimRun` 的"同一个窗口只认领得到一次"靠的是
 * 进程内的串行队列，与 `EventStore` 自己的写入队列同级。`DocStore.write` 是后写胜、
 * 没有 CAS，`EventStore` 层也没有任何 fencing——两个 daemon 同时活着的那个窗口里，
 * 这两条都会失效。那是宿主生命周期那一侧要解决的问题（design §2.2），本模块只做到
 * "在一个进程里说得出真话"，并且不假装做到了更多。
 *
 * **三、校验的边界与 `schedule.ts` 的 `assertValidTask` 逐条对齐**，那一半住在
 * `./task-doc.ts`（本文件到了 `max-lines` 的上限，而那条缝本来就该分开：文档解析
 * 一个字节的存储都不认识）。
 */
import type { DocKey, DocStore, EventStore } from '@topos/core';

import {
  assertId,
  assertUserId,
  corruptTask,
  documentOf,
  invalidTask,
  invalidUserId,
  parseRun,
  parseTask,
  readStatus,
  readText,
  readTimeZone,
  taskFrom,
  taskIdOf,
} from '../task-doc.js';
import {
  AUTOMATION_TASK_SUFFIX,
  automationTaskKey,
  automationTasksPrefix,
  type AutomationRunInput,
  type AutomationRunRecord,
  type AutomationTask,
} from '../types.js';

export type {
  AutomationApprovedMode,
  AutomationEffectiveRange,
  AutomationRunInput,
  AutomationRunRecord,
  AutomationRunStatus,
  AutomationTask,
  AutomationTrigger,
  SummonRef,
} from '../types.js';
export {
  automationRunsDirSegments,
  automationTaskDirSegments,
  automationTaskKey,
  automationTasksPrefix,
} from '../types.js';

export interface AutomationStoreOptions {
  /**
   * 任务定义的落点。**只要五件事**：读、写、删、按前缀枚举，外加一个**可选的** `stat`。
   * 不收整个 `DocStore` 是因为多出来的每一个方法都会变成将来换实现时的额外负担。
   *
   * `stat` 在 `DocStore` 上本来就是可选的（本地盘一次 `stat` 就有答案，别的后端未必
   * 答得出写入时刻），只有导出诊断信息用得着它：**任务文档是原子写**，每次保存都换一份
   * 新的 inode，于是那个时刻就等于"最后一次保存是什么时候"——而那正是「我改的那一下
   * 到底存进去没有」这类报障唯一说得清的证据。答不出就那一格缺席，不编一个出来。
   */
  readonly docs: Pick<DocStore, 'read' | 'write' | 'delete' | 'list' | 'stat'>;
  /**
   * 运行记录的落点。**由组合根造好传进来**——本模块不具体化任何接缝
   * （根是 `<home>/users/<uid>/automation/runs`，见 `automationRunsDirSegments`）。
   */
  readonly runs: EventStore<AutomationRunRecord>;
  readonly userId: string;
  /** 墙钟。**必填**：时刻是入参不是环境，否则用例只能靠睡觉去验时间。 */
  readonly now: () => number;
  /**
   * 文档没写 `timeZone` 时补哪一个（通常是本机时区）。
   *
   * **必填，理由与 `now` 一字不差**：时区同样是环境事实而不是常量。在这里读一次
   * `Intl.DateTimeFormat().resolvedOptions().timeZone` 会让"同一份文档"在两台机器上
   * 解析成两条不同的任务，而分歧不会以任何形式现形；交给组合根，则那个决定至少
   * 写在一个地方，用例里也钉得住。
   */
  readonly defaultTimeZone: string;
  /** 任务文档的读改写互斥；生产环境由文件锁实现，覆盖多个宿主进程。 */
  readonly mutations?: AutomationMutationCoordinator | undefined;
}

export interface AutomationMutationCoordinator {
  runExclusive<T>(key: string, task: () => Promise<T>): Promise<T>;
}

/** 一份读不回来的任务文档。**它自己那条错原样带着**——那是用户唯一照得着修的东西。 */
export interface AutomationTaskFailure {
  /** 文档的键，也就是它在盘上的位置。 */
  readonly key: DocKey;
  /** 文件名推出来的任务标识。 */
  readonly taskId: string;
  readonly error: unknown;
}

/**
 * 逐条读一遍的结果：**读得回来的与读不回来的分开交**。
 *
 * 这不是把「坏记录显式报错」那条规矩放宽了（文件头第一条），而是把"谁来处置"这件事
 * 交给调用方。两个调用方要的东西正好相反：
 *
 *  - 「定时任务」那一页要的是**整份失败**——列表里少一条而不说，正是那条规矩要防的
 *    数据事故，于是 {@link AutomationStore.listTasks} 照旧抛。
 *  - 调度主循环要的是**部分失败**——一份手改坏的文档让**其余全部任务**一并停摆，
 *    而界面上的说法会是"调度已停止推进"，指向一个完全错误的方向。
 *
 * 少了这个方法，后者只能靠"整轮作废"实现，那正是它此前的行为。
 */
export interface AutomationTaskScan {
  readonly tasks: readonly AutomationTask[];
  readonly failures: readonly AutomationTaskFailure[];
}

/**
 * 一份任务文档**原样的样子**：盘上那串字节，加上它最后一次被写下的时刻。
 *
 * 与 {@link AutomationTaskScan} 的分工是「事实 vs 结论」：那一份交的是解析出来的
 * 任务对象（调度要拿它去判），这一份交的是**没有经过任何解释的原文**——导出诊断信息
 * 时要的正是它，因为「解析层有没有改写过什么」这个问题，解析后的对象天然答不了。
 *
 * `parseError` 与 `raw` **不互斥**：一份读得回字节、解析不了的文档两样都有，
 * 而它恰恰是排障时最要紧的那一种。
 */
export interface AutomationRawTask {
  readonly taskId: string;
  /** 它在盘上的位置（`DocKey`）。 */
  readonly key: DocKey;
  /** 原文。读不回来（枚举之后被删了）时缺席。 */
  readonly raw?: string;
  /** 解析不了时那条错的措辞。解析得了就缺席。 */
  readonly parseError?: string;
  /** 最后一次写下它的时刻。存储后端答不出来时缺席，**不拿 0 顶上**。 */
  readonly savedAtEpochMs?: number;
}

export interface AutomationStore {
  /** 逐条读一遍，坏的那些单独交出来（见 {@link AutomationTaskScan}）。 */
  scanTasks(): Promise<AutomationTaskScan>;
  /**
   * 逐条读**原样的字节**（见 {@link AutomationRawTask}）。
   *
   * **一条都不因为解析失败而丢**：这个方法的调用方是导出诊断信息那一条路，
   * 而坏掉的那份文档正是它最想带走的东西。
   */
  scanRawTasks(): Promise<readonly AutomationRawTask[]>;
  /** 全部任务。**有一份读不回来就整份失败**，与 `scanTasks` 的分工见那边。 */
  listTasks(): Promise<readonly AutomationTask[]>;
  /** 不存在返回 `null`——「没有」是正常状态，不是异常（与 `DocStore.read` 同构）。 */
  readTask(id: string): Promise<AutomationTask | null>;
  /** 新建或整条替换。校验与读盘同一套，因此存得进去的一定读得回来。 */
  writeTask(task: AutomationTask): Promise<AutomationTask>;
  /** 仅在不存在时新建；重名返回 `null`。检查与写入属于同一个互斥区。 */
  createTask(task: AutomationTask): Promise<AutomationTask | null>;
  /** 在最新版本上改动；不存在返回 `null`。读取与写入属于同一个互斥区。 */
  updateTask(
    id: string,
    update: (task: AutomationTask) => AutomationTask | Promise<AutomationTask>,
  ): Promise<AutomationTask | null>;
  /** 物理删，与用户手工删掉那个文件是同一件事；本就不存在时返回 `false`。 */
  deleteTask(id: string): Promise<boolean>;
  /** 追加一条运行记录，连同**当时那份任务定义的快照**。 */
  appendRun(input: AutomationRunInput): Promise<AutomationRunRecord>;
  /**
   * 认领一个触发窗口：没被处置过就写一条记录并返回它，已经处置过则返回 `null`。
   *
   * **进程内互斥**，不是跨进程的（见文件头第二条）。
   */
  claimRun(input: AutomationRunInput): Promise<AutomationRunRecord | null>;
  listRuns(taskId: string): Promise<readonly AutomationRunRecord[]>;
  /**
   * 这个任务留下过**几条**运行记录。
   *
   * **不是 `listRuns().length`**：那要把每条记录读上来再解析一遍，而调用方（导出
   * 诊断信息前那张让用户挑的清单）只要一个数。一条每五分钟跑一次、跑了一年的任务是
   * 十万条记录——为了在清单上显示「十万次」把它们解析一遍，是在用户表达任何兴趣
   * 之前先付掉全部代价。走 `EventStore.lastSeq`：序号由存储层连续分配，最大序号就是
   * 条数，空流是 0。
   *
   * **它不解析记录，因此一条坏记录不会让它抛。** 这与 `listRuns` 的 fail-closed 不
   * 冲突：这个方法回答的是"有几条"，不是"它们是什么"。清单上那个数偏乐观（坏的也
   * 数进去了）远好过整张清单因为一条坏记录打不开，而真要去读它们的是导出那一步，
   * 那里本来就会把读不出来的如实写进包里。
   */
  countRuns(taskId: string): Promise<number>;
  /**
   * 这个任务的这个窗口**跑过没有**。
   *
   * 语义是"已被处置过"而非"成功过"：`skipped` 同样占位，否则"错过的窗口跳过、
   * 不补跑"这条规矩在下一个 tick 就失效了。
   */
  hasRun(taskId: string, windowKey: string): Promise<boolean>;
}

/**
 * 这份文档最后一次被写下的时刻，答不出就是一个**空对象**（那一格因此整个缺席）。
 *
 * `stat` 是 `DocStore` 上的可选能力；它自己抛（权限、IO）时也走缺席那一档——
 * 导出诊断信息不该因为一个附加字段读不到而整份失败。
 */
async function savedAtOf(
  docs: AutomationStoreOptions['docs'],
  key: DocKey,
): Promise<{ savedAtEpochMs?: number }> {
  try {
    const info = await docs.stat?.(key);
    /*
     * **取 `modifiedAt`，不是 `createdAt`。**
     *
     * 要的语义逐字写在那个字段上（「最后一次写入时刻」），而 `createdAt` 是「首次
     * 写入时刻」。曾经取过后者，靠的是一条绕路的推理——"任务文档是原子写，每次保存
     * 都换一份新的 inode，于是创建时刻约等于最后保存时刻"。那条推理在 APFS/ext4 上
     * 碰巧成立，**在 Windows 上会断**：NTFS 的文件系统隧道（KB 172190，缺省 15 秒
     * 窗口）专门为"写临时文件再改名替换"这种保存模式设计，会把原文件的创建时刻重新
     * 贴到同名新文件上——而 `writeFileAtomic` 干的正是这件事，`rename` 与旧 inode
     * 消失是同一瞬间，永远落在那个窗口里。
     *
     * 后果不是少一格数据，是**在唯一的要害上给出一个自信的错值**：用户建完任务又
     * 编辑过，这里却报第一次创建的时刻，排障的人据此判定"那次编辑没落盘"——恰好坐实
     * 了他本来要证伪的假设。而这份功能就是为 Windows 上那个现象造的。
     */
    return info === undefined ? {} : { savedAtEpochMs: info.modifiedAt };
  } catch {
    return {};
  }
}

/**
 * 这份原文解析得了吗；解析得了就是一个**空对象**。
 *
 * 措辞原样取自那条错——它带着文件位置与"请修正该文件后重试"，而那是读这份包的人
 * 唯一照得着修的东西。
 */
function parseErrorOf(
  key: DocKey,
  taskId: string,
  raw: string,
  defaultTimeZone: string,
): { parseError?: string } {
  try {
    assertId(taskId, corruptTask(key, taskId));
    parseTask(key, taskId, raw, defaultTimeZone);
    return {};
  } catch (error: unknown) {
    return { parseError: error instanceof Error ? error.message : String(error) };
  }
}

/** 任务定义那一面（`DocStore`）。 */
type TaskFacet = Pick<
  AutomationStore,
  | 'scanTasks'
  | 'scanRawTasks'
  | 'listTasks'
  | 'readTask'
  | 'writeTask'
  | 'createTask'
  | 'updateTask'
  | 'deleteTask'
>;

async function readTaskFrom(
  docs: AutomationStoreOptions['docs'],
  userId: string,
  defaultTimeZone: string,
  id: string,
): Promise<AutomationTask | null> {
  const taskId = assertId(id, invalidTask(String(id)));
  const key = automationTaskKey(userId, taskId);
  const text = await docs.read(key);
  return text === null ? null : parseTask(key, taskId, text, defaultTimeZone);
}

async function writeTaskTo(
  docs: AutomationStoreOptions['docs'],
  userId: string,
  defaultTimeZone: string,
  task: AutomationTask,
): Promise<AutomationTask> {
  const id = assertId(task?.taskId, invalidTask(String(task?.taskId)));
  const normalized = taskFrom(id, task as unknown as Record<string, unknown>, {
    fail: invalidTask(id),
    defaultTimeZone,
  });
  await docs.write(automationTaskKey(userId, id), documentOf(normalized));
  return normalized;
}

function createTaskFacet(
  docs: AutomationStoreOptions['docs'],
  userId: string,
  defaultTimeZone: string,
  mutations: AutomationMutationCoordinator,
): TaskFacet {
  const prefix = automationTasksPrefix(userId);
  /**
   * 逐条读。**只兜住"这一份文档"的失败**——`docs.list` 自己抛就一路抛出去：
   * 那不是"某一条坏了"，那是整个任务目录读不动，调用方一条任务都不该以为自己见过。
   */
  const scanTasks = async (): Promise<AutomationTaskScan> => {
    const tasks: AutomationTask[] = [];
    const failures: AutomationTaskFailure[] = [];
    for (const key of await docs.list(prefix)) {
      if (!key.endsWith(AUTOMATION_TASK_SUFFIX)) {
        // 不叫 `.json` 的邻居从来没声称自己是任务：笔记、编辑器备份都在这一档。
        continue;
      }
      const id = taskIdOf(key);
      try {
        assertId(id, corruptTask(key, id));
        const text = await docs.read(key);
        if (text === null) {
          // 枚举之后、读取之前被删掉：这是"这里没有文档"，不是损坏。
          continue;
        }
        tasks.push(parseTask(key, id, text, defaultTimeZone));
      } catch (error: unknown) {
        failures.push({ key, taskId: id, error });
      }
    }
    return { tasks, failures };
  };

  /**
   * 逐条读原样的字节。**与 `scanTasks` 共用同一条枚举规矩**（不叫 `.json` 的邻居
   * 不是任务），但**任何一条都不因为解析失败而丢**——它的调用方要的正是坏掉的那一份。
   *
   * `stat` 是可选能力：答不出、或者读它出岔子，那一格就缺席。为一个说不出的时刻
   * 编一个值，会让"这份文档到底什么时候被改的"这个问题得到一个自信的错误答案。
   */
  const scanRawTasks = async (): Promise<readonly AutomationRawTask[]> => {
    const rows: AutomationRawTask[] = [];
    for (const key of await docs.list(prefix)) {
      if (!key.endsWith(AUTOMATION_TASK_SUFFIX)) {
        continue;
      }
      const taskId = taskIdOf(key);
      const raw = await docs.read(key);
      if (raw === null) {
        // 枚举之后、读取之前被删掉：这是"这里没有文档"，不是损坏，也就没什么可带走的。
        continue;
      }
      rows.push({
        taskId,
        key,
        raw,
        ...(await savedAtOf(docs, key)),
        ...parseErrorOf(key, taskId, raw, defaultTimeZone),
      });
    }
    return rows;
  };

  const readTask = (id: string) => readTaskFrom(docs, userId, defaultTimeZone, id);
  const writeTask = (task: AutomationTask) => writeTaskTo(docs, userId, defaultTimeZone, task);

  return {
    scanTasks,
    scanRawTasks,

    async listTasks(): Promise<readonly AutomationTask[]> {
      const scan = await scanTasks();
      const first = scan.failures[0];
      if (first !== undefined) {
        // **整份失败，且抛的是那份文档自己那条错**（带文件位置、带下一步）。
        // 概括成一句"有任务读不出来"会把用户唯一照得着修的东西丢掉。
        throw first.error;
      }
      return scan.tasks;
    },

    readTask,

    async writeTask(task: AutomationTask): Promise<AutomationTask> {
      const id = assertId(task?.taskId, invalidTask(String(task?.taskId)));
      return mutations.runExclusive(id, () => writeTask(task));
    },

    async createTask(task: AutomationTask): Promise<AutomationTask | null> {
      const id = assertId(task?.taskId, invalidTask(String(task?.taskId)));
      return mutations.runExclusive(id, async () =>
        (await readTask(id)) === null ? writeTask(task) : null,
      );
    },

    async updateTask(id, update): Promise<AutomationTask | null> {
      const taskId = assertId(id, invalidTask(String(id)));
      return mutations.runExclusive(taskId, async () => {
        const current = await readTask(taskId);
        if (current === null) {
          return null;
        }
        const next = await update(current);
        return next === current ? current : writeTask(next);
      });
    },

    async deleteTask(id: string): Promise<boolean> {
      const taskId = assertId(id, invalidTask(String(id)));
      return mutations.runExclusive(taskId, () => docs.delete(automationTaskKey(userId, taskId)));
    },
  };
}

/** 运行记录那一面（`EventStore`），连同幂等键的查与认领。 */
type RunFacet = Pick<
  AutomationStore,
  'appendRun' | 'claimRun' | 'listRuns' | 'countRuns' | 'hasRun'
>;

function createRunFacet(
  runs: EventStore<AutomationRunRecord>,
  now: () => number,
  defaultTimeZone: string,
): RunFacet {
  // 串行化"先查后写"：两次并发认领若各自读到同一份历史，就会各写一条记录。
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    // 前一次失败不连坐：队列只排队，不传播失败。
    const next = queue.then(job, job);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const scan = async function* (taskId: string): AsyncGenerator<AutomationRunRecord> {
    const stream = assertId(taskId, invalidTask(String(taskId)));
    for await (const stored of runs.read(stream)) {
      yield parseRun(stream, stored.seq, stored.value, defaultTimeZone);
    }
  };

  const recordOf = (input: AutomationRunInput): AutomationRunRecord => {
    const id = assertId(input.task?.taskId, invalidTask(String(input.task?.taskId)));
    const fail = invalidTask(id);
    const detail = input.detail === undefined ? undefined : readText(input.detail, '说明', fail);
    return {
      taskId: id,
      windowKey: readText(input.windowKey, '触发窗口', fail),
      at: now(),
      status: readStatus(input.status, fail),
      ...(detail === undefined ? {} : { detail }),
      // 快照走同一套校验并**重建一个对象**：记下的不是调用方那个引用，
      // 他之后改自己那份改不动已经写进审计的这一条。
      task: taskFrom(id, input.task as unknown as Record<string, unknown>, {
        fail,
        defaultTimeZone,
      }),
    };
  };

  const seen = async (taskId: string, windowKey: string): Promise<boolean> => {
    for await (const record of scan(taskId)) {
      if (record.windowKey === windowKey) {
        return true;
      }
    }
    return false;
  };

  const append = async (record: AutomationRunRecord): Promise<AutomationRunRecord> => {
    await runs.append(record.taskId, [record]);
    return record;
  };

  return {
    async appendRun(input: AutomationRunInput): Promise<AutomationRunRecord> {
      const record = recordOf(input);
      return enqueue(() => append(record));
    },

    async claimRun(input: AutomationRunInput): Promise<AutomationRunRecord | null> {
      const record = recordOf(input);
      return enqueue(async () =>
        (await seen(record.taskId, record.windowKey)) ? null : append(record),
      );
    },

    async listRuns(taskId: string): Promise<readonly AutomationRunRecord[]> {
      const out: AutomationRunRecord[] = [];
      for await (const record of scan(taskId)) {
        out.push(record);
      }
      return out;
    },

    countRuns(taskId: string): Promise<number> {
      // 标识仍然过一遍校验：拼错的标识该当场说清楚，不该悄悄回一个 0。
      return runs.lastSeq(assertId(taskId, invalidTask(String(taskId))));
    },

    hasRun(taskId: string, windowKey: string): Promise<boolean> {
      return seen(taskId, windowKey);
    },
  };
}

export function createAutomationStore(options: AutomationStoreOptions): AutomationStore {
  const userId = assertUserId(options.userId, invalidUserId(String(options.userId)));
  /*
   * 注入的缺省时区也要验：它拼错的话，每一份没写时区的文档都会在读取时抛错，
   * 而错会指向那些文档——真正坏掉的却是组合根传进来的这一个值。在这里验一次，
   * 报错就指得准。
   */
  const defaultTimeZone = readTimeZone(
    options.defaultTimeZone,
    options.defaultTimeZone,
    invalidTask(userId),
  );
  let queue: Promise<unknown> = Promise.resolve();
  const fallback: AutomationMutationCoordinator = {
    runExclusive<T>(_key: string, task: () => Promise<T>): Promise<T> {
      const next = queue.then(task, task);
      queue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };
  return {
    ...createTaskFacet(options.docs, userId, defaultTimeZone, options.mutations ?? fallback),
    ...createRunFacet(options.runs, options.now, defaultTimeZone),
  };
}
