import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **这一份守的是判断逻辑，不是 Win32 本身。**
 *
 * `attachWindowsJob` 只在 `process.platform === 'win32'` 时被 `supervisor.ts` 动态导入，
 * 而它做的每一件事都要经过 `kernel32.dll`。在非 Windows 机器上那个库根本加载不了，
 * 也就没有「真实路径」可跑。本用例把 `koffi` 这一层整个换掉，钉住三件在任何平台上都
 * 一样成立的事：**失败时句柄不泄漏**、**限制没设上就不许把进程塞进 Job**、
 * **dispose 幂等**。
 *
 * 测不到的部分如实记：结构体的真实内存布局、`JobObjectExtendedLimitInformation` 这个
 * 信息类编号在真实内核上的语义、以及句柄随宿主进程退出被内核回收这条最终保障，
 * 都只有在真实 Windows 上才成立。那一段由 `test/node/windows-entry.test.ts`
 * （`it.runIf(process.platform === 'win32')`）承接。
 */
const koffi = vi.hoisted(() => {
  const SIZES: Readonly<Record<string, number>> = {
    int64_t: 8,
    uint64_t: 8,
    uint32_t: 4,
    size_t: 8,
    uintptr_t: 8,
  };
  interface Layout {
    readonly size: number;
    readonly offsets: Record<string, number>;
    readonly align: number;
  }
  const layouts = new Map<object, Layout>();
  const measure = (type: unknown): { size: number; align: number } => {
    if (typeof type === 'string') {
      return { size: SIZES[type]!, align: SIZES[type]! };
    }
    const layout = layouts.get(type as object)!;
    return { size: layout.size, align: layout.align };
  };
  const calls: { name: string; args: readonly unknown[] }[] = [];
  const results = new Map<string, unknown>();
  const loaded: string[] = [];
  const module = {
    load(libraryName: string) {
      loaded.push(libraryName);
      return {
        func(signature: string) {
          const name = /(\w+)\s*\(/u.exec(signature)![1]!;
          return (...args: readonly unknown[]) => {
            calls.push({ name, args });
            return results.get(name);
          };
        },
      };
    },
    struct(fields: Record<string, unknown>): object {
      const token = { struct: Object.keys(fields).join(',') };
      const offsets: Record<string, number> = {};
      let cursor = 0;
      let align = 1;
      for (const [field, type] of Object.entries(fields)) {
        const measured = measure(type);
        cursor = Math.ceil(cursor / measured.align) * measured.align;
        offsets[field] = cursor;
        cursor += measured.size;
        align = Math.max(align, measured.align);
      }
      layouts.set(token, { size: Math.ceil(cursor / align) * align, offsets, align });
      return token;
    },
    array(type: string, count: number): object {
      const token = { array: `${type}x${count}` };
      layouts.set(token, { size: SIZES[type]! * count, offsets: {}, align: SIZES[type]! });
      return token;
    },
    sizeof: (type: object) => layouts.get(type)!.size,
    offsetof: (type: object, field: string) => layouts.get(type)!.offsets[field]!,
  };
  return { module, calls, results, loaded };
});

vi.mock('koffi', () => ({ default: koffi.module }));

const { attachWindowsJob } = await import('@/node/windows-job.js');

const JOB = { handle: 'job' };
const PROCESS = { handle: 'process' };
const closedHandles = () =>
  koffi.calls.filter((call) => call.name === 'CloseHandle').map((call) => call.args[0]);
const named = (name: string) => koffi.calls.filter((call) => call.name === name);

beforeEach(() => {
  koffi.calls.length = 0;
  koffi.loaded.length = 0;
  koffi.results.clear();
  koffi.results.set('CreateJobObjectW', JOB);
  koffi.results.set('OpenProcess', PROCESS);
  koffi.results.set('SetInformationJobObject', 1);
  koffi.results.set('AssignProcessToJobObject', 1);
  koffi.results.set('CloseHandle', 1);
  koffi.results.set('GetLastError', 5);
});

describe('Windows 进程树监督', () => {
  it('把「Job 关闭即杀光成员」写进限制，再拿它接管目标进程', () => {
    const dispose = attachWindowsJob(4321);

    const basicFlagsOffset = 16;
    const [job, infoClass, limits, length] = named('SetInformationJobObject')[0]!.args as [
      unknown,
      number,
      Buffer,
      number,
    ];
    expect(job).toBe(JOB);
    // JobObjectExtendedLimitInformation；写错编号内核会拒绝整份限制。
    expect(infoClass).toBe(9);
    expect(length).toBe(limits.length);
    // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE：少了它，宿主崩溃后整棵进程树留在机器上。
    expect(limits.readUInt32LE(basicFlagsOffset)).toBe(0x2000);
    // TERMINATE | SET_QUOTA，正是 AssignProcessToJobObject 要求的两项权限。
    expect(named('OpenProcess')[0]!.args).toEqual([0x0101, 0, 4321]);
    expect(named('AssignProcessToJobObject')[0]!.args).toEqual([JOB, PROCESS]);
    expect(koffi.loaded).toEqual(['kernel32.dll']);

    // 目标进程的句柄用完即关；Job 句柄要留在宿主手里，否则内核当场清理整棵树。
    expect(closedHandles()).toEqual([PROCESS]);

    dispose();
    dispose();
    expect(closedHandles()).toEqual([PROCESS, JOB]);
  });

  it('限制设不上就不把进程塞进 Job，并且不留下句柄', () => {
    koffi.results.set('SetInformationJobObject', 0);

    expect(() => attachWindowsJob(4321)).toThrow();

    // 一个没有 KILL_ON_JOB_CLOSE 的 Job 接管进程，等于静默失去这层保护。
    expect(named('AssignProcessToJobObject')).toHaveLength(0);
    expect(closedHandles()).toEqual([JOB, PROCESS]);
  });

  it('接管失败时 Job 与进程句柄都关掉', () => {
    koffi.results.set('AssignProcessToJobObject', 0);

    expect(() => attachWindowsJob(4321)).toThrow();

    expect(closedHandles()).toEqual([JOB, PROCESS]);
  });

  it('打不开目标进程时不对空句柄调 CloseHandle，Job 仍要关掉', () => {
    koffi.results.set('OpenProcess', null);

    expect(() => attachWindowsJob(4321)).toThrow();

    expect(named('SetInformationJobObject')).toHaveLength(0);
    expect(closedHandles()).toEqual([JOB]);
  });

  it('连 Job 都建不出来时直接失败，不去碰目标进程', () => {
    koffi.results.set('CreateJobObjectW', null);

    expect(() => attachWindowsJob(4321)).toThrow();

    expect(named('OpenProcess')).toHaveLength(0);
    expect(closedHandles()).toEqual([]);
  });
});
