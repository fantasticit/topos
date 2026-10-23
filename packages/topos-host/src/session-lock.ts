import type { DocStore } from '@topos/core';

import { HostError } from './errors.js';
import { isProcessAlive } from './process-alive.js';
import type { SessionLockRecord } from './types.js';

const LOCK_PREFIX = 'locks/sessions';

function lockKey(sessionId: string): string {
  return `${LOCK_PREFIX}/${sessionId}.json`;
}

export async function readLock(
  docs: DocStore,
  sessionId: string,
): Promise<SessionLockRecord | null> {
  const raw = await docs.read(lockKey(sessionId));
  if (raw === null) {
    return null;
  }
  const parsed = JSON.parse(raw) as SessionLockRecord;
  return parsed;
}

/**
 * 锁的持有者**还在不在**。
 *
 * 这把锁挡的是「两个活着的进程同时写一份会话日志」。持有者已经不在了，它就什么都
 * 没在挡，只是在挡用户——实测的形态是：旧 host 被杀（`app dev` 重启、崩溃）后锁留在
 * 盘上，新 host 起来接不回那个会话，用户刷新之后发现「这个对话废了」，而字节全在盘上。
 *
 * **判定本身在 `process-alive.ts`，本包只有那一份**（此前抄了三份，收编的理由写在
 * 那个文件头）。这里仍留一个名字，是因为"锁的持有者还在不在"与"随便哪个 pid 在不在"
 * 在读代码时不是同一句话；而**"转出的就是那一份、不是抄来的第四份"由用例守着**
 * （`test/process-alive.test.ts` 断言的是同一性，不是"两边都答 true"）。
 */
export const isHolderAlive = isProcessAlive;

/**
 * 会话被另一个活着的进程握着时，**抛给用户的那句话**。
 *
 * ## 为什么这句话要单独拎出来
 *
 * 它逐字显示在用户面前：桌面端 `SubmitError.tsx` 把宿主原话原样摆在提示的第二行。
 * 所以它同时是产品文案和排障线索，两条标准都得过。
 *
 * 原话是「会话 s1 正被 **desktop-host** pid=4321 占用。」，两个毛病各自独立：
 *
 *  1. `desktop-host` 是代码里的键（`SessionLockRecord.owner` 那个字面量），
 *     `control/rules/user-facing-copy.md` 禁令一明写不许把内部标识当名词抛给用户；
 *  2. **daemon 化之后它还是句假话**——握着锁的不再是"桌面端的 sidecar"，
 *     而是一个不随窗口退出的后台服务（design §2.2 与退役清单 §十）。
 *
 * ## 这句话怎么组织
 *
 * 三段式（`control/rules/user-facing-copy.md`）：发生了什么 / 为什么 / 下一步。下一步指的是
 * 界面上真实存在的那个动作——`SubmitError.tsx` 里那颗「强制接管」按钮，`session.takeover`
 * 就是它按下去调的那条。**不指任何页面路径**：这条提示本来就摆在输入框旁边，
 * 按钮与它同框。
 *
 * **进程号留着，但不带字段名。** `pid=` 是把锁记录上的字段直接抛出去；一个裸的号码
 * 加一句人话的标签，排障要的信息一个字节不少（那是事后唯一能对上号的东西），
 * 而用户读到的是中文。
 *
 * **不带会话标识**：那是一串 uuid，用户对不上号，而这条提示本来就摆在他正看着的
 * 那条会话旁边。
 */
export function sessionBusyMessage(holderPid: number): string {
  return (
    '该会话正被另一个进程使用，本次请求未执行。' +
    '同一条会话在同一时刻只能由一个进程写入，否则会话记录会留下两份互相矛盾的内容。' +
    '请回到正在使用该会话的窗口继续，或选择「强制接管」后重试。' +
    `（占用它的进程号：${String(holderPid)}）`
  );
}

export interface AcquireLockOptions {
  /**
   * **抢**：持有者还活着也照取。
   *
   * 只有用户显式点了「强制接管」才会走到这里——抢过来意味着两个写者可能同时写
   * 同一份会话日志，而那正是这把锁存在的全部理由。自动接管等于把锁摘了；
   * 让用户点一下，是把"我知道另一边是我自己"这个判断交给唯一有资格做它的人。
   */
  readonly force?: boolean | undefined;
  /** 这一次进程的身份（`ToposHost.lifecycleId`）。见 `SessionLockRecord.holder`。 */
  readonly holder?: string | undefined;
  readonly now?: (() => Date) | undefined;
}

export async function acquireLock(
  docs: DocStore,
  sessionId: string,
  pid: number,
  options: AcquireLockOptions = {},
): Promise<SessionLockRecord> {
  const now = options.now ?? (() => new Date());
  const existing = await readLock(docs, sessionId);
  /*
   * 已经是自己的锁就直接认。
   *
   * `adoptIfOnDisk` 会对同一个会话反复走这一路（每次 `submit` 都走），
   * 把「自己握着」当成冲突的话，一个会话只发得出第一句。
   */
  const mine = existing !== null && existing.pid === pid;
  if (mine && existing.holder === options.holder) {
    return existing;
  }
  /*
   * 同一个 pid **但记录上不是同一次进程**（旧格式锁没有 `holder`，或 pid 被系统
   * 回收后落到本进程头上）。
   *
   * 两件事都要做对：
   *
   *  - **不能当冲突**。存活性判定此刻必然说"活着"（活的正是本进程），照常走下去
   *    就是给自己报一个 `SESSION_LOCKED`——那个会话一句话都发不出去。
   *  - **也不能原样返回**。返回了记录就仍是旧格式，而本进程已经把它记进名册，
   *    `releaseLock` 的持有者判定于是永远不成立，这把锁**永远还不掉**；下一次启动
   *    会为它打一行"原持有者已不在，接管"，而那行 stderr 的全部价值就是
   *    "留在盘上的锁才说明上次不是正常退出"。
   *
   * 所以：跳过下面的冲突判定，直接往下走把记录改写成本次身份。
   */
  if (mine) {
    // 落到下面的写入。
  } else if (existing !== null && options.force === true) {
    // 抢一把活着的锁**必须留痕**：另一端毫不知情，而这行日志是事后唯一能说明
    // "为什么那次运行的日志里混着两个写者"的东西。
    process.stderr.write(
      `[topos-host] 强制接管会话 ${sessionId}：原持有者 pid=${String(existing.pid)}。\n`,
    );
  } else if (existing !== null && isHolderAlive(existing.pid)) {
    throw new HostError('SESSION_LOCKED', sessionBusyMessage(existing.pid), { rpcCode: -32002 });
  }
  if (existing !== null && !mine && options.force !== true) {
    /*
     * 接管一把死锁**要留痕**。
     *
     * 静默改写会把「上一个进程是怎么没的」这件事抹干净，而那恰恰是排障时唯一
     * 还剩下的线索——桌面端的 sidecar 崩了不会有别的地方记下来。
     */
    process.stderr.write(
      `[topos-host] 接管会话 ${sessionId} 的锁：原持有者 pid=${String(existing.pid)} 已不在。\n`,
    );
  }
  const record: SessionLockRecord = {
    sessionId,
    owner: 'desktop-host',
    pid,
    ...(options.holder === undefined ? {} : { holder: options.holder }),
    acquiredAt: now().toISOString(),
  };
  await docs.write(lockKey(sessionId), JSON.stringify(record));
  return record;
}

/**
 * 交还锁。**只交还自己那把。**
 *
 * 无条件删除会在两条路上删掉别人的锁：强制接管改了锁文件却不通知原持有者
 * （原持有者的名册里还留着它），以及 pid 被系统回收之后顶着旧号的新进程。
 * 删掉之后下一个进程看到的是"没有锁"，于是静默取锁——两个活着的写者同时写
 * 一份只追加日志，而 EventStore 层没有任何 fencing。
 *
 * 不给 `holder` 时退回无条件删除：调用方明确表示"这把就是要删"（用例与
 * 手工清理走这条）。**产线路径一律带上它。**
 */
export async function releaseLock(
  docs: DocStore,
  sessionId: string,
  holder?: string,
): Promise<void> {
  if (holder !== undefined) {
    const existing = await readLock(docs, sessionId);
    if (existing !== null && existing.holder !== holder) {
      return;
    }
  }
  await docs.delete(lockKey(sessionId));
}
