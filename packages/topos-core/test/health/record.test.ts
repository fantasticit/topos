/**
 * 心跳记录的**编解码与监管方式**——`@topos/core` 那一份。
 *
 * 这两组用例随 `health/record.ts` 从 `@topos/host` 下沉过来（`topos-plugin-automation`
 * design §4）。它们守的东西一个字没变，而搬过来之后守的是**两个组合根共用的**那一份：
 * 判据一旦漂了，桌面宿主与命令行会同时说错话，而不是各说各的。
 *
 * 其中「旧格式没有终局标记」那一条尤其不能丢：`lifecycle` 这一格是
 * `topos-daemon-lifecycle` 那一轮为了区分"正常收场"与"没收场就没的"新加的，
 * 而旧记录的读法（缺这一格读成 `running`）是**旧写方的契约**，不是补默认值。
 * 把它读成"整份作废"，一份记着「上一次活着」的旧记录会在升级后第一次读时被判成
 * `unreadable`，那一格的起点当场丢掉——正是那一轮刚修好的 bug 换个方式复发。
 */
import { describe, expect, it } from 'vitest';

import { parseHeartbeat, supervisionFromArgv, type HeartbeatRecord } from '@/health/record';
import { evaluateHealth } from '@/health/verdict';

const BEAT_MS = 5_000;
const TICK_MS = 30_000;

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
