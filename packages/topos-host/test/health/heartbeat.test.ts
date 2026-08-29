import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { parseHeartbeat, supervisionFromArgv, type HeartbeatRecord } from '@/health/record';
import { heartbeatStagingPath, startHeartbeat, type HeartbeatTimerSeam } from '@/health/heartbeat';
import { evaluateHealth } from '@/health/verdict';

const BEAT_MS = 5_000;
const TICK_MS = 30_000;
const PATH = '/run/topos/heartbeat.json';
/** 卡死现场里空转多少轮调度间隔——要多到足够越过陈旧窗口。 */
const MISSED_ROUNDS = 4;

/**
 * 手动定时器。**没有一处 `setTimeout`**：本仓铁律是"固定墙钟 sleep 不算等待"，
 * 而心跳的全部语义都在"第几拍写了什么"上，与真实时间无关。
 */
function manualTimer() {
  const entries: { fn: () => void; intervalMs: number }[] = [];
  const seam: HeartbeatTimerSeam = (fn, intervalMs) => {
    const entry = { fn, intervalMs };
    entries.push(entry);
    return () => {
      const at = entries.indexOf(entry);
      if (at !== -1) {
        entries.splice(at, 1);
      }
    };
  };
  return {
    seam,
    armed: () => entries.length,
    intervalMs: () => entries[0]?.intervalMs,
    fire: () => {
      for (const entry of [...entries]) {
        entry.fn();
      }
    },
  };
}

function harness(overrides: { supervision?: 'platform' | 'on-demand' } = {}) {
  const timer = manualTimer();
  const writes: string[] = [];
  const swept: string[] = [];
  const errors: unknown[] = [];
  const clock = { ms: 0 };
  const beat = startHeartbeat({
    path: PATH,
    pid: 4242,
    supervision: overrides.supervision ?? 'platform',
    now: () => clock.ms,
    beatIntervalMs: BEAT_MS,
    scheduleIntervalMs: TICK_MS,
    schedule: timer.seam,
    write: (_path, text) => {
      writes.push(text);
    },
    sweepLegacyStaging: (path) => {
      swept.push(path);
    },
    onError: (error) => {
      errors.push(error);
    },
  });
  /**
   * 盘上那一份的读法。**逐字照 `automation/wiring.ts` 的 `lastAliveIn()`**：
   * 读文本 → `parseHeartbeat` → 取字段。断言走这条路而不是 `beat.snapshot()`，
   * 是因为"错过了几次"那一格拿到的就是这条路的产物，快照里有而文件里没有的东西
   * 对它一点用都没有。
   */
  const last = (): HeartbeatRecord => {
    const text = writes[writes.length - 1];
    const parsed = text === undefined ? undefined : parseHeartbeat(text);
    if (parsed === undefined) {
      throw new Error('心跳还没写出来，或者写出来的东西读不回来');
    }
    return parsed;
  };
  return { timer, writes, swept, errors, clock, beat, last };
}

describe('心跳', () => {
  it('起来就先写一拍，不等第一个间隔过去', () => {
    const h = harness();
    expect(h.writes).toHaveLength(1);
    expect(h.last().beatEpochMs).toBe(0);
    expect(h.last().lastScheduledEpochMs).toBeNull();
    expect(h.timer.armed()).toBe(1);
    expect(h.timer.intervalMs()).toBe(BEAT_MS);
  });

  it('心跳文件自带两个间隔与监管方式，读方不必自己写死一份', () => {
    const h = harness({ supervision: 'on-demand' });
    const written = h.last();
    expect(written.beatIntervalMs).toBe(BEAT_MS);
    expect(written.scheduleIntervalMs).toBe(TICK_MS);
    expect(written.supervision).toBe('on-demand');
    expect(written.pid).toBe(4242);
  });

  it('只有心跳定时器写文件；调度成功一轮本身不写', () => {
    const h = harness();
    const before = h.writes.length;
    h.clock.ms = 1_000;
    h.beat.markScheduled();
    expect(h.writes).toHaveLength(before);
    h.timer.fire();
    expect(h.writes).toHaveLength(before + 1);
  });

  it('拍一次心跳**不**推进「最后一次成功调度」', () => {
    const h = harness();
    h.beat.markScheduled();
    h.clock.ms = 1_000;
    h.timer.fire();
    h.clock.ms = 2_000;
    h.timer.fire();
    expect(h.last().beatEpochMs).toBe(2_000);
    expect(h.last().lastScheduledEpochMs).toBe(0);
  });

  it('主循环卡死时心跳照拍，且判出来是「不健康」而不是「健康」', async () => {
    const h = harness();
    h.beat.markScheduled();

    // 主循环卡在一次永不结束的等待上（模型请求挂着、退避里）：这之后
    // `markScheduled` 再也不会被调用，而心跳的定时器与它没有任何关系。
    let release = (): void => {};
    const wedged = new Promise<void>((resolve) => {
      release = resolve;
    });
    void wedged.then(() => {
      h.beat.markScheduled();
    });

    for (let round = 1; round <= MISSED_ROUNDS; round += 1) {
      h.clock.ms = round * TICK_MS;
      h.timer.fire();
    }

    const stuck = h.last();
    expect(stuck.beatEpochMs).toBe(MISSED_ROUNDS * TICK_MS);
    expect(stuck.lastScheduledEpochMs).toBe(0);

    const verdict = evaluateHealth({
      reading: { kind: 'present', record: stuck },
      nowEpochMs: h.clock.ms,
      isProcessAlive: () => true,
    });
    expect(verdict.state).toBe('unhealthy');
    expect(verdict.reason).toBe('schedule-stale');

    // 主循环缓过来之后，同一条判据要认得出它已经恢复。
    release();
    await wedged;
    h.timer.fire();
    const recovered = evaluateHealth({
      reading: { kind: 'present', record: h.last() },
      nowEpochMs: h.clock.ms,
      isProcessAlive: () => true,
    });
    expect(recovered.state).toBe('running');
    expect(recovered.reason).toBe('healthy');
  });

  /**
   * **本组用例的存在理由。**
   *
   * 正常收场从前把心跳文件删掉，而这一轮把"关掉应用"变成了正常收场的默认路径。于是
   * 「应用未运行期间错过了几次」那一格的起点（`beatEpochMs`）在最主要的场景上一次都
   * 取不到——`automation/wiring.ts` 的 `lastAliveIn()` 读不到文件就是 `undefined`，
   * 那一格整个缺席，且沿途一声不响。
   */
  it('正常收场留下一份终局记录，「上一次活着是什么时候」仍读得回来', () => {
    const h = harness();
    h.clock.ms = 9_000;
    h.timer.fire();

    h.clock.ms = 11_000;
    h.beat.stop();

    // 终局那一刻就是"最后一次活着"，比最后一拍（9 秒）更近，也更真。
    expect(h.last().beatEpochMs).toBe(11_000);
    expect(h.last().lifecycle).toBe('closed');
    expect(h.timer.armed()).toBe(0);
    const before = h.writes.length;
    h.timer.fire();
    expect(h.writes).toHaveLength(before);
  });

  it('终局记录判成「没在跑」，不是「异常退出」', () => {
    const h = harness();
    h.clock.ms = 11_000;
    h.beat.stop();

    const verdict = evaluateHealth({
      reading: { kind: 'present', record: h.last() },
      nowEpochMs: 10 ** 9,
      isProcessAlive: () => false,
    });
    expect(verdict.state).toBe('stopped');
    expect(verdict.reason).toBe('absent');
  });

  it('停两次只写一份终局记录，也只扫一次残留', () => {
    const h = harness();
    h.beat.stop();
    const after = h.writes.length;
    h.beat.stop();
    expect(h.writes).toHaveLength(after);
    expect(h.swept).toStrictEqual([PATH]);
  });

  it('终局记录写不下去同样不许把调用方打死', () => {
    const timer = manualTimer();
    const errors: unknown[] = [];
    const writes: string[] = [];
    const beat = startHeartbeat({
      path: PATH,
      pid: 7,
      supervision: 'platform',
      now: () => 0,
      beatIntervalMs: BEAT_MS,
      scheduleIntervalMs: TICK_MS,
      schedule: timer.seam,
      write: (_path, text) => {
        // 第一拍写得进去，收场那一份写不进去（盘在这中间满了）。
        if (writes.length > 0) {
          throw new Error('磁盘满了');
        }
        writes.push(text);
      },
      sweepLegacyStaging: () => {},
      onError: (error) => {
        errors.push(error);
      },
    });

    expect(() => {
      beat.stop();
    }).not.toThrow();
    expect(errors).toHaveLength(1);
  });

  it('写不出去不许把调用方打死，但要留下线索', () => {
    const timer = manualTimer();
    const errors: unknown[] = [];
    const beat = startHeartbeat({
      path: PATH,
      pid: 7,
      supervision: 'platform',
      now: () => 0,
      beatIntervalMs: BEAT_MS,
      scheduleIntervalMs: TICK_MS,
      schedule: timer.seam,
      write: () => {
        throw new Error('磁盘满了');
      },
      sweepLegacyStaging: () => {},
      onError: (error) => {
        errors.push(error);
      },
    });
    expect(errors).toHaveLength(1);
    timer.fire();
    expect(errors).toHaveLength(2);
    beat.stop();
  });
});

describe('谁负责重启它', () => {
  it('平台托管是**显式开关**：没有那一位就是「由壳按需拉起」，不猜', () => {
    expect(supervisionFromArgv(['--home', '/tmp/x'])).toBe('on-demand');
    expect(supervisionFromArgv(['--supervised'])).toBe('platform');
    expect(supervisionFromArgv([])).toBe('on-demand');
  });

  it('argv 推不出「不知道」这一档——那一档只属于读不出心跳的读方', () => {
    expect(supervisionFromArgv(['--supervised', '--home', '/tmp/x'])).not.toBe('unknown');
    expect(supervisionFromArgv(['--supervised=maybe'])).toBe('on-demand');
  });
});

describe('心跳文件的编解码', () => {
  it('读不回来的东西一律是 undefined，不许半信半疑地凑一份出来', () => {
    expect(parseHeartbeat('')).toBeUndefined();
    expect(parseHeartbeat('{')).toBeUndefined();
    expect(parseHeartbeat('null')).toBeUndefined();
    expect(parseHeartbeat('{"version":1}')).toBeUndefined();
    expect(parseHeartbeat(JSON.stringify({ version: 2, pid: 1 }))).toBeUndefined();
  });

  it('缺一个必要字段就整份作废（半份心跳比没有心跳更坏）', () => {
    const full = {
      version: 1,
      pid: 4242,
      startedEpochMs: 0,
      beatEpochMs: 1,
      lastScheduledEpochMs: null,
      supervision: 'platform',
      beatIntervalMs: BEAT_MS,
      scheduleIntervalMs: TICK_MS,
      lifecycle: 'running',
    };
    expect(parseHeartbeat(JSON.stringify(full))?.pid).toBe(4242);
    for (const key of Object.keys(full)) {
      if (key === 'lifecycle') {
        // 唯一的例外，理由见下一条用例。
        continue;
      }
      const partial: Record<string, unknown> = { ...full };
      delete partial[key];
      expect(parseHeartbeat(JSON.stringify(partial))).toBeUndefined();
    }
  });

  /**
   * **旧格式仍读得回来，且读成「在运行」——这不是猜，是旧写方的契约。**
   *
   * 旧版正常收场会把心跳文件删掉。因此一份没有 `lifecycle` 的记录还留在盘上，只可能
   * 是它**没收场就没了**——"在运行"正是它当时的状态，不是补出来的默认值。
   *
   * 作废那条路（抬版本号）的代价是反的：升级之后第一次读，一份记着"上一次活着"的
   * 旧记录会被判成 `unreadable`（"状态无法确认"），既丢掉那个时刻，又把一次本该说
   * "它异常退出了"的判定降成一句含糊话。
   */
  it('旧格式没有终局标记，读成「在运行」——那正是它当时的状态', () => {
    const legacy = {
      version: 1,
      pid: 4242,
      startedEpochMs: 0,
      beatEpochMs: 1_700_000_000_000,
      lastScheduledEpochMs: null,
      supervision: 'platform',
      beatIntervalMs: BEAT_MS,
      scheduleIntervalMs: TICK_MS,
    };
    const parsed = parseHeartbeat(JSON.stringify(legacy));
    expect(parsed?.lifecycle).toBe('running');
    expect(parsed?.beatEpochMs).toBe(1_700_000_000_000);
    expect(
      evaluateHealth({
        reading: { kind: 'present', record: parsed as HeartbeatRecord },
        nowEpochMs: 1_700_000_000_001,
        isProcessAlive: () => false,
      }).reason,
    ).toBe('exited');
  });

  it('终局标记认不出的取值整份作废，不当成「在运行」', () => {
    const weird = {
      version: 1,
      pid: 4242,
      startedEpochMs: 0,
      beatEpochMs: 1,
      lastScheduledEpochMs: null,
      supervision: 'platform',
      beatIntervalMs: BEAT_MS,
      scheduleIntervalMs: TICK_MS,
      lifecycle: 'suspended',
    };
    expect(parseHeartbeat(JSON.stringify(weird))).toBeUndefined();
  });
});

/**
 * **缺省落盘那条路：中间文件名不许是固定的。**
 *
 * 上面那些用例一律注入 `write`，于是真正跑在产线上的那一份此前**一行都没被跑到**。
 * 它的固定名 `<目标>.tmp` 在用户机器的排障日志里留下过十三行
 * `心跳落盘失败：ENOENT: rename …/daemon-health.json.tmp → …/daemon-health.json`
 * ——两个后台服务同时拍心跳，用的是同一个名字，一个的 rename 把另一个的中间文件
 * 端走了。
 *
 * 判据落在**两条结构性事实**上，不落在"这次没报错"：名字每次都不一样（两个写者
 * 撞不上），以及名字是 `<目标>.<uuid>.tmp` 那个形状（`stale-temp.ts` 的清扫按这个
 * 形状精确匹配，认不出别的写法，于是残留会永远留在盘上）。
 */
describe('缺省落盘：中间文件带 uuid，不是固定名', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'topos-heartbeat-'));
  const target = path.join(dir, 'daemon-health.json');

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('两次落盘用的不是同一个中间文件名——两个写者撞不到一起', () => {
    expect(heartbeatStagingPath(target)).not.toBe(heartbeatStagingPath(target));
  });

  it('中间文件名是 stale-temp 认得的那个形状，残留下一次启动扫得掉', () => {
    // 判据逐字取自 `stale-temp.ts`：那边放宽一个字，这里就该红。
    const shape = /\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;
    expect(shape.test(heartbeatStagingPath(target))).toBe(true);
  });

  it('真的落盘；收场之后留下的正好是那一份终局记录，没有任何残留', () => {
    const clock = { ms: 1_000 };
    const beat = startHeartbeat({
      path: target,
      pid: 4242,
      supervision: 'platform',
      now: () => clock.ms,
      beatIntervalMs: BEAT_MS,
      scheduleIntervalMs: TICK_MS,
      schedule: () => () => undefined,
    });

    expect(parseHeartbeat(readFileSync(target, 'utf8'))?.pid).toBe(4242);
    expect(readdirSync(dir)).toEqual(['daemon-health.json']);

    clock.ms = 2_000;
    beat.stop();
    // 中间文件一个不剩，心跳记录还在——而且是收场那一刻写下的那一份。
    expect(readdirSync(dir)).toEqual(['daemon-health.json']);
    const closed = parseHeartbeat(readFileSync(target, 'utf8'));
    expect(closed?.lifecycle).toBe('closed');
    expect(closed?.beatEpochMs).toBe(2_000);
  });
});
