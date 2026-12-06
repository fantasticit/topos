import type { AgentEnvelope, HostSession, QueuedInput, SessionPhase } from './types.js';

export type { QueuedInput } from './types.js';

export interface SessionRecord {
  readonly sessionId: string;
  readonly workspaceId: string;
  /**
   * 这条会话在**本进程**里被建起来的时刻（epoch 毫秒）。
   *
   * **只对"盘上还没有任何字节"的新会话有意义。** 从盘上接管回来的那些
   * （`adoptIfOnDisk`）拿到的是接管那一刻，不是它当初开始的时刻——列表排序因此
   * 一律以盘上第一份字节的写入时刻为准，只有盘上查不到时才退到这一位。
   */
  readonly createdAt?: number;
  phase: SessionPhase;
  statusRevision: number;
  lastStatus?: Extract<AgentEnvelope, { type: 'status' }>;
  /** 当前实际运行的输入标识，不包含仍在排队的输入。 */
  activeInputId?: string;
  run?: HostSession['run'];
  readonly inputQueue: QueuedInput[];
  /**
   * 队里那句话**已经交出去、还没走到 driver**。
   *
   * ## 为什么光看相位不够
   *
   * 放行一条排队的会话是「出队 + 交给 `submit`」，而 `submit` 要跨好几个 `await`
   * （解析模型档案、接管盘上的会话）才走到 driver，相位也是到那时才落成 `running`。
   * 在这段窗口里，这条会话的相位仍是 `queued`、预算也还没被占——于是：
   *
   *  - 下一次「腾出一格」的通知会把**同一条会话再放行一次**（缺省上限是 4，
   *    两条运行同拍收场是常态）；
   *  - 用户此刻新发的一句会被判成"可以直接跑"，抢在更早那句前面执行。
   *
   * 这一格就是那段窗口的名字：**`queued` 加上它，才等于"还轮不到它、也没有在飞的
   * 派发"**。它是纯内存状态，不进任何信封——界面看到的相位一个字都没变。
   *
   * **记的是那一项的身份，不是一个布尔。** 用户此刻可能正要撤掉、改掉或插队那一项，
   * 而它已经交出去了；只有记着身份，回执才说得出「你点的那一项刚被放行」，而不是
   * 把它与「根本没有这个 id」混成同一句话。
   */
  dispatchingId?: string;
  /** 正在主输入框中编辑的队列项；认领时必须跳过。 */
  editingId?: string;
  abort?: ((reason: string) => void) | undefined;
  lastSeq: number;
  /** 已发出的序号，**按运行分桶**：序号由 `ServerJournal` 按运行计数，桶也得按运行。 */
  emittedSeqs: Map<string, Set<number>>;
  frames: unknown[];
  /** 本进程接管时，盘上日志已经写到哪一条；缺席表示会话由本进程新建。 */
  historyThroughSeq?: number;
}

/** {@link SessionTable.claimQueued} 那三档。判别式，理由见那个方法。 */
export type QueuedClaim =
  | { readonly kind: 'input'; readonly input: QueuedInput }
  | { readonly kind: 'dispatching' }
  | { readonly kind: 'editing' }
  | { readonly kind: 'empty' };

export function createSessionTable(): SessionTable {
  return new SessionTable();
}

/**
 * **用户自己按的停止**。界面据这一条保持静默——他知道自己停了什么，再给他一块
 * 「这次运行没有做完」的黄告示只是噪音。其余几种中止都必须说出口。
 *
 * 它是一个**转出的常量**而不是散在各处的字面量：界面要拿它比对，两边各写一份
 * 中文串的话，改一个字就会让"该静默的说了话、该说话的静默了"，而没有一处会报错。
 */
export const USER_STOP_REASON = '用户手动停止';

/** 会话被移出内存表（归档 / 收场）时的中止原因。**不是用户按的停止**。 */
const REMOVE_REASON = '该会话已被移除（归档，或后台服务停止）';

export class SessionTable {
  private readonly sessions = new Map<string, SessionRecord>();

  setActiveInput(sessionId: string, inputId: string | undefined): void {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return;
    }
    delete session.activeInputId;
    if (inputId !== undefined) {
      session.activeInputId = inputId;
    }
  }

  get(sessionId: string): SessionRecord | undefined {
    return this.sessions.get(sessionId);
  }

  setHistoryBoundary(sessionId: string, seq: number): void {
    this.require(sessionId).historyThroughSeq = seq;
  }

  list(): readonly HostSession[] {
    return [...this.sessions.values()].map((session) => viewOf(session));
  }

  /**
   * `createdAt` **由调用方给**，这一层不读钟：读钟的类没法验"两条会话的先后"，
   * 而那正是任务列表要的东西。接管盘上已有的会话时不给——它真正的时刻在盘上。
   */
  create(sessionId: string, workspaceId: string, createdAt?: number): HostSession {
    if (this.sessions.has(sessionId)) {
      throw new Error(`会话 ${sessionId} 已存在。`);
    }
    const record: SessionRecord = {
      sessionId,
      workspaceId,
      ...(createdAt === undefined ? {} : { createdAt }),
      phase: 'idle',
      statusRevision: 0,
      lastSeq: 0,
      emittedSeqs: new Map(),
      frames: [],
      inputQueue: [],
    };
    this.sessions.set(sessionId, record);
    return viewOf(record);
  }

  setPhase(sessionId: string, phase: SessionPhase, run?: HostSession['run']): void {
    const record = this.require(sessionId);
    record.phase = phase;
    record.statusRevision += 1;
    delete record.lastStatus;
    if (phase === 'running' || phase === 'needs-input') {
      delete record.dispatchingId;
    }
    if (phase === 'idle' || phase === 'error') {
      delete record.activeInputId;
    }
    if (run !== undefined) {
      (record as { run?: HostSession['run'] }).run = run;
    } else if (phase === 'idle' || phase === 'error') {
      delete (record as { run?: HostSession['run'] }).run;
    }
  }

  /**
   * 记下一帧，并回答"这一帧是不是新的"。
   *
   * **去重的作用域是一次运行，不是一个会话。** 序号由 `ServerJournal` 按运行计数
   * （`createServerJournal({ runId })`，每次运行从头数），而这张表活得和会话一样久。
   * 拿会话级的集合去挡运行级的序号，第二次运行的第 1 号会撞上第一次留下的第 1 号
   * ——`emitFrame` 于是直接 return，**一帧都发不出去**，用户在同一个会话里说第二句话
   * 界面上没有任何反应。每次都点"新建任务"就撞不上，所以它能一直藏着。
   *
   * **每一轮各一个桶，不是"当前那一轮一个桶"。** 上一轮派出去的成员比团长活得久，
   * 它的帧在下一轮开始之后才发出来（帧序实测见 `test/late-frame-run.test.ts`）。
   * 只留当前那一轮的集合时，那一帧会被记进**新这一轮**的账上：新这一轮真正的同号帧
   * 随后撞上它，直接 return——那一段内容在界面上凭空消失，没有任何一处报错。
   *
   * 同一次运行内的重复仍然要挡：断线续传会重发，挡不住就会让同一段内容出现两次。
   * 桶跟着会话一起走，与 `frames` 同寿命——那份帧表本来就按会话留全量。
   */
  rememberFrame(sessionId: string, seq: number, frame: unknown, runId?: string): boolean {
    const record = this.require(sessionId);
    // 帧说不出自己是哪一轮的（老帧）时落进同一个桶，退回按会话去重。
    const key = runId ?? '';
    let bucket = record.emittedSeqs.get(key);
    if (bucket === undefined) {
      bucket = new Set();
      record.emittedSeqs.set(key, bucket);
    }
    if (bucket.has(seq)) {
      return false;
    }
    bucket.add(seq);
    record.lastSeq = Math.max(record.lastSeq, seq);
    record.frames.push(frame);
    if (record.run !== undefined) {
      (record as { run?: HostSession['run'] }).run = {
        runId: record.run.runId,
        lastSeq: record.lastSeq,
      };
    }
    return true;
  }

  /**
   * 这个会话在内存里积压的帧。
   *
   * **不认识的会话返回空表，不抛。** 会话列表现在带着盘上的历史会话
   * （进程重启前留下的），客户端会对每一条订阅——而它们本来就没有内存帧：
   * 已经结束的会话，字节在会话日志里。把"没有积压"当成错误，会让一次订阅
   * 打死整个 sidecar（实测撞到过，用户看到的是一串 ECONNRESET）。
   *
   * 其余用 `require` 的地方不动：`setPhase` / `enqueue` 那些操作确实要求
   * 会话在内存里，那时抛是对的。
   */
  framesAfter(sessionId: string, fromSeq: number): readonly unknown[] {
    const record = this.sessions.get(sessionId);
    if (record === undefined) {
      return [];
    }
    return record.frames.filter((frame) => seqOf(frame) > fromSeq);
  }

  enqueue(sessionId: string, input: QueuedInput): void {
    this.require(sessionId).inputQueue.push(input);
  }

  /**
   * 这条会话此刻排着的那些话，**只读快照**。
   *
   * 不认识的会话返回空表、不抛：会话列表里带着盘上的历史会话，客户端会对每一条
   * `attach`，而它们本来就没有内存队列（与 `framesAfter` 同一条理由）。
   *
   * 调用方**不得改它**——改序与删除一律走本表自己的方法，否则「派发中」那半个保证
   * （出队与置位在同一次同步调用里完成）会被从旁边绕过去。
   */
  queueOf(sessionId: string): readonly QueuedInput[] {
    return this.sessions.get(sessionId)?.inputQueue ?? [];
  }

  /**
   * 已经交出去、还没落到 driver 的那一项是谁；没有就是 `undefined`。
   *
   * 队列那三条变更用它把「你点的那一项刚被放行」与「根本没有这个 id」分开——两者在
   * 队列里都表现为"找不到"，但对用户是完全不同的两句话。
   */
  dispatchingIdOf(sessionId: string): string | undefined {
    return this.sessions.get(sessionId)?.dispatchingId;
  }

  beginQueuedEdit(sessionId: string, id: string): boolean {
    const record = this.require(sessionId);
    if (record.editingId !== undefined && record.editingId !== id) {
      return false;
    }
    record.editingId = id;
    return true;
  }

  endQueuedEdit(sessionId: string, id: string): void {
    const record = this.sessions.get(sessionId);
    if (record?.editingId === id) {
      delete record.editingId;
    }
  }

  /**
   * 照给定的身份顺序重排队列，**认不出的身份忽略、没提到的按原相对次序缀在后面**。
   *
   * 传全量身份而不是「从 i 挪到 j」：出队随时可能发生（泵认领、放行失败回填），
   * 用户按下"上移"时看到的那个下标，请求送达时可能已经指向别人了。
   */
  reorderQueue(sessionId: string, ids: readonly string[]): void {
    const record = this.sessions.get(sessionId);
    if (record === undefined) {
      return;
    }
    const byId = new Map(record.inputQueue.map((item) => [item.id, item]));
    const picked = ids.flatMap((id) => {
      const item = byId.get(id);
      if (item === undefined) {
        return [];
      }
      byId.delete(id);
      return [item];
    });
    record.inputQueue.splice(0, record.inputQueue.length, ...picked, ...byId.values());
  }

  /** 撤掉队里的那一项，回答"撤掉了没有"。 */
  removeQueued(sessionId: string, id: string): boolean {
    const record = this.sessions.get(sessionId);
    const queue = record?.inputQueue;
    const at = queue?.findIndex((item) => item.id === id) ?? -1;
    if (queue === undefined || at < 0) {
      return false;
    }
    queue.splice(at, 1);
    if (record?.editingId === id) {
      delete record.editingId;
    }
    return true;
  }

  /**
   * 取走此刻排着的插话（`delivery: 'steer'`），按交上来的顺序。正在主输入框里编辑的那一项
   * 不取——它在改，改完还是插话，下一次模型调用之前再取。
   */
  takeSteers(sessionId: string): readonly QueuedInput[] {
    const record = this.sessions.get(sessionId);
    if (record === undefined) {
      return [];
    }
    const taken = record.inputQueue.filter(
      (item) => item.delivery === 'steer' && item.id !== record.editingId,
    );
    if (taken.length > 0) {
      record.inputQueue.splice(
        0,
        record.inputQueue.length,
        ...record.inputQueue.filter((item) => !taken.includes(item)),
      );
    }
    return taken;
  }

  /**
   * 这一轮收场了，还没被取走的插话改成普通排队（位置不动），由收尾照常放行。回答"有没有改到"。
   */
  settleSteers(sessionId: string): boolean {
    const queue = this.sessions.get(sessionId)?.inputQueue;
    let changed = false;
    queue?.forEach((item, index) => {
      if (item.delivery === 'steer') {
        queue[index] = { ...item, delivery: undefined };
        changed = true;
      }
    });
    return changed;
  }

  /** 就地改掉那一项的文本，**位置不动**；回答"改到了没有"。 */
  updateQueued(
    sessionId: string,
    id: string,
    text: string,
    images?: import('./types.js').InputImages,
  ): boolean {
    const queue = this.sessions.get(sessionId)?.inputQueue;
    const at = queue?.findIndex((item) => item.id === id) ?? -1;
    const current = at < 0 ? undefined : queue?.[at];
    if (queue === undefined || current === undefined) {
      return false;
    }
    queue[at] = { ...current, text, ...images };
    return true;
  }

  /*
   * **这里从前有一个 `dequeue`。它没了。**
   *
   * 它只剩过一个调用点——run driver 的收尾——而那一处正是缺陷所在：出队之后又走
   * 一次要过排队闸的 `submit`，于是队里还剩东西时刚出队那句被塞回队尾并就此停住
   * （原委见 `run-queue.ts` 的 `drainAfterRun`）。收尾改走泵之后它零调用者，
   * 而「有实现、有导出、全仓没人调」正是本仓点过名的那种欠账。
   *
   * 出队这件事现在只有一个正确形态：{@link claimQueued}——它在**同一次同步调用**里
   * 出队并置「派发中」，中间没有 `await`。裸的 `shift` 拿不到那半个保证，留着它
   * 就是留一条绕过去的路。
   */

  /**
   * 取走队首那一句，**并把这条会话标记成"派发中"**。
   *
   * 三档而不是一个可空值：调用方对这三种情形的反应完全不同（见 `run-queue.ts` 的
   * `pumpQueuedSessions`）——
   *
   *  - `input`——拿到了，去跑它；
   *  - `dispatching`——**已经有一条在飞了，别再派**（少了这一档就是同一条会话被
   *    放行两次，而两轮并发跑在同一条会话上，会话日志、上下文与写锁全都假定不会
   *    发生这件事）；
   *  - `empty`——相位说它在排队，队里却什么都没有，把相位落回去。
   *
   * **出队与置位在同一次同步调用里完成**，中间没有 `await`：这正是它必须是一个
   * 方法、而不是"先问一句再取一次"的理由。
   */
  claimQueued(sessionId: string): QueuedClaim {
    const record = this.sessions.get(sessionId);
    if (record === undefined) {
      return { kind: 'empty' };
    }
    if (record.dispatchingId !== undefined) {
      return { kind: 'dispatching' };
    }
    if (record.inputQueue[0]?.id === record.editingId) {
      if (record.inputQueue.length === 1) {
        return { kind: 'editing' };
      }
      const editing = record.inputQueue.shift();
      if (editing !== undefined) {
        record.inputQueue.push(editing);
      }
    }
    const input = record.inputQueue.shift();
    if (input === undefined) {
      return { kind: 'empty' };
    }
    record.dispatchingId = input.id;
    return { kind: 'input', input };
  }

  /**
   * 直提的一句进入异步准备前占住会话派发位。与 {@link claimQueued} 同一条不变量：
   * 一条会话同时只能有一句从排队判定走向 driver。
   */
  beginDispatch(sessionId: string, inputId: string): boolean {
    const record = this.sessions.get(sessionId);
    if (record === undefined || record.dispatchingId !== undefined) {
      return false;
    }
    record.dispatchingId = inputId;
    return true;
  }

  /**
   * 那一句又跑不成了（放行途中预算被别人占满）：**原样放回队首**。
   *
   * 队尾是错的：它本来排在最前面，塞到后面等于把用户的两句话调个个儿，而没有任何
   * 一处会说。
   */
  requeueFront(sessionId: string, input: QueuedInput): void {
    this.sessions.get(sessionId)?.inputQueue.unshift(input);
  }

  /** 那一句已经走到 driver（或者没走成）：只摘掉属于它自己的「派发中」。 */
  releaseDispatch(sessionId: string, inputId: string): void {
    const record = this.sessions.get(sessionId);
    if (record?.dispatchingId === inputId) {
      delete record.dispatchingId;
    }
  }

  /**
   * 这条会话**还有话没跑**吗：队里压着的，或者已经交出去、还没落地的那一句。
   *
   * `submit` 用它决定新来的一句该不该直接跑。只看相位是不够的，理由与
   * {@link SessionRecord.dispatchingId} 上写的是同一条：那段窗口里相位还是 `queued`，
   * 而"直接跑"会让两句乱序执行。
   */
  hasBacklog(sessionId: string): boolean {
    const record = this.sessions.get(sessionId);
    return (
      record !== undefined && (record.inputQueue.length > 0 || record.dispatchingId !== undefined)
    );
  }

  /**
   * 把这条会话**还没轮到的那些话全部丢掉**，回答"丢掉了没有"。
   *
   * 用户按停止时要用它：一条卡在 `queued` 上的会话没有 `abort` 可掐（那个回调是
   * run driver 真跑起来才绑的），只清相位而留着队列的话，下一次预算腾出来时那句话
   * 会自己冒出来跑一遍——用户明明停掉了它。
   *
   * **不认识的会话当成"没有可丢的"**，不抛：停止是用户随手按的一下，为一条已经
   * 归档掉的会话报一次错，界面上是一句他无从下手的失败。
   */
  clearQueue(sessionId: string): boolean {
    const record = this.sessions.get(sessionId);
    if (record === undefined) {
      return false;
    }
    /*
     * **「派发中」也算"有东西可撤"**，尽管那一句已经取不回来了。
     *
     * 取不回来是因为它已经交给 `submit`，而那是一条在飞的调用链。**这里如实记一笔
     * 已知的窗口**：用户恰好在这几毫秒里按下停止时，那一句仍会跑起来——随后
     * `bindAbort` 才装上，`interruptSession` 里那次 `interrupt` 早就过去了。
     *
     * 修好的那一半是：相位会落回去、队里其余的全部撤掉。修之前是**永远撤不掉**
     * （队列原样留着，预算一腾出来它又自己冒出来跑一遍）。
     */
    const pending = record.inputQueue.length > 0 || record.dispatchingId !== undefined;
    if (!pending) {
      return false;
    }
    record.inputQueue.length = 0;
    delete record.dispatchingId;
    return true;
  }

  bindAbort(sessionId: string, abort: (reason: string) => void): void {
    this.require(sessionId).abort = abort;
  }

  /**
   * 掐掉这条会话正在跑的那一轮。
   *
   * **原因必填**。能掐一次运行的至少有三样——用户按了停止、会话被归档、宿主收场——
   * 而它们在中止信号上此前完全同形；界面对中止又是静默的，于是后两种在屏幕上就成了
   * 「上一轮对话莫名结束」（用户实测原话）。给了原因之后，`run.finished` 才带得出
   * `interruptedBy`，界面也才分得清哪一种该说出口。
   */
  interrupt(sessionId: string, reason: string): void {
    const record = this.sessions.get(sessionId);
    record?.abort?.(reason);
  }

  remove(sessionId: string): SessionRecord | undefined {
    const record = this.sessions.get(sessionId);
    if (record === undefined) {
      return undefined;
    }
    record.abort?.(REMOVE_REASON);
    this.sessions.delete(sessionId);
    return record;
  }

  require(sessionId: string): SessionRecord {
    const record = this.sessions.get(sessionId);
    if (record === undefined) {
      throw new Error(`会话 ${sessionId} 不存在。`);
    }
    return record;
  }
}

function viewOf(record: SessionRecord): HostSession {
  return {
    sessionId: record.sessionId,
    workspaceId: record.workspaceId,
    phase: record.phase,
    statusRevision: record.statusRevision,
    ...(record.createdAt === undefined ? {} : { createdAt: record.createdAt }),
    ...(record.run === undefined ? {} : { run: record.run }),
  };
}

function seqOf(frame: unknown): number {
  if (typeof frame === 'object' && frame !== null && 'seq' in frame) {
    const seq = (frame as { seq: unknown }).seq;
    return typeof seq === 'number' ? seq : 0;
  }
  return 0;
}
