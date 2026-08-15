import type { HostSession, SessionPhase } from './types.js';

export interface SessionRecord {
  readonly sessionId: string;
  readonly workspaceId: string;
  phase: SessionPhase;
  run?: HostSession['run'];
  readonly inputQueue: string[];
  abort?: (() => void) | undefined;
  lastSeq: number;
  emittedSeqs: Set<number>;
  /** 上面那个集合属于哪一次运行。换了运行就换一套序号。 */
  seqRunId?: string | undefined;
  frames: unknown[];
}

export function createSessionTable(): SessionTable {
  return new SessionTable();
}

export class SessionTable {
  private readonly sessions = new Map<string, SessionRecord>();

  get(sessionId: string): SessionRecord | undefined {
    return this.sessions.get(sessionId);
  }

  list(): readonly HostSession[] {
    return [...this.sessions.values()].map((session) => viewOf(session));
  }

  create(sessionId: string, workspaceId: string): HostSession {
    if (this.sessions.has(sessionId)) {
      throw new Error(`会话 ${sessionId} 已存在。`);
    }
    const record: SessionRecord = {
      sessionId,
      workspaceId,
      phase: 'idle',
      lastSeq: 0,
      emittedSeqs: new Set(),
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
   * 同一次运行内的重复仍然要挡：断线续传会重发，挡不住就会让同一段内容出现两次。
   */
  rememberFrame(sessionId: string, seq: number, frame: unknown, runId?: string): boolean {
    const record = this.require(sessionId);
    if (runId !== undefined && record.seqRunId !== runId) {
      // 换了一次运行：序号从头开始，上一轮的集合对这一轮没有意义。
      // **帧不清**——它们是这个会话的转录，续传时还要重发给客户端。
      record.seqRunId = runId;
      record.emittedSeqs = new Set();
    }
    if (record.emittedSeqs.has(seq)) {
      return false;
    }
    record.emittedSeqs.add(seq);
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

  enqueue(sessionId: string, text: string): void {
    this.require(sessionId).inputQueue.push(text);
  }

  dequeue(sessionId: string): string | undefined {
    return this.require(sessionId).inputQueue.shift();
  }

  bindAbort(sessionId: string, abort: () => void): void {
    this.require(sessionId).abort = abort;
  }

  interrupt(sessionId: string): void {
    const record = this.sessions.get(sessionId);
    record?.abort?.();
  }

  remove(sessionId: string): SessionRecord | undefined {
    const record = this.sessions.get(sessionId);
    if (record === undefined) {
      return undefined;
    }
    record.abort?.();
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
