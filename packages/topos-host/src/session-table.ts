import type { HostSession, QueuedInput, SessionPhase } from './types.js';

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
  run?: HostSession['run'];
  readonly inputQueue: QueuedInput[];
  abort?: ((reason: string) => void) | undefined;
  lastSeq: number;
  /** 已发出的序号，**按运行分桶**：序号由 `ServerJournal` 按运行计数，桶也得按运行。 */
  emittedSeqs: Map<string, Set<number>>;
  frames: unknown[];
}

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

  get(sessionId: string): SessionRecord | undefined {
    return this.sessions.get(sessionId);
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

  dequeue(sessionId: string): QueuedInput | undefined {
    return this.require(sessionId).inputQueue.shift();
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
    if (record === undefined || record.inputQueue.length === 0) {
      return false;
    }
    record.inputQueue.length = 0;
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
