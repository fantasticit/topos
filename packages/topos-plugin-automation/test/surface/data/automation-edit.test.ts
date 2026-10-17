// @vitest-environment jsdom
/**
 * 定时任务的**新建 / 编辑 / 删除**那三条线，取数层这一半。
 *
 * 三件事在这里被钉死，每一件都对应一个"改坏了没有任何一处会说"的形态：
 *
 *  1. **新建时现造的标识必须合法。** 它就是盘上那个文件名，宿主 `assertId` 拒的东西
 *     在界面上表现为"点了保存，一条红字，而用户没填过任何叫标识的东西"。
 *  2. **编辑要的那一份来自 `automation.read`，不是列表那一份。** 列表视图
 *     （`asAutomationTasks`）丢掉了 `prompt` / `graceSeconds` / `effectiveRange` /
 *     `anchorEpochMs`，拿它开编辑页等于用一份残缺的草稿覆盖用户的文档。
 *  3. **`automation.save` 的回执套两层**（`result.task.task`），且它是落盘后那一份。
 *     少剥一层拿到的是 `{ task, nextRun }`，`name` 与 `trigger` 全都读不出来。
 */
import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_DELETE,
  AUTOMATION_LIST,
  AUTOMATION_READ,
  AUTOMATION_RUN,
  AUTOMATION_RUNS,
  AUTOMATION_SAVE,
  AUTOMATION_TASK_ID,
  asAutomationTaskFields,
  deleteAutomationTask,
  loadAutomation,
  newAutomationTaskId,
  readAutomationTask,
  runAutomationTask,
  saveAutomationTask,
} from '@/surface/data/automation-commands.js';
import type { AutomationTaskFields } from '@/surface/model/automation-draft.js';
import type { HostBridge } from '@topos/ui/rpc.js';

const MAR1_0930_SHANGHAI = Date.UTC(2026, 2, 1, 1, 30);

/** 宿主那侧一条完整的任务文档：**界面上那张列表用不到的字段，这里一格不少**。 */
const STORED = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  workspaceId: 'ws-1',
  prompt: '汇总昨天的进展。',
  approvedMode: 'workspace-write',
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: '2026-03-01', untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

const FIELDS: AutomationTaskFields = {
  name: '每日晨报',
  enabled: true,
  workspaceId: 'ws-1',
  prompt: '汇总昨天的进展。',
  approvedMode: 'workspace-write',
  networkRead: false,
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: '2026-03-01', untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

function bridgeAnswering(answers: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> | undefined }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> | undefined }> = [];
  return {
    calls,
    async call(method, params) {
      calls.push({ method, params });
      if (!(method in answers)) {
        throw new Error(`没有替身回答 ${method}`);
      }
      return answers[method];
    },
  };
}

it('同一次执行的提交与最终事件在列表中合成最新状态', async () => {
  const bridge = bridgeAnswering({
    [AUTOMATION_LIST]: {
      tasks: [{ task: STORED, nextRun: { state: 'unknown' } }],
      scheduler: { state: 'running' },
    },
    [AUTOMATION_RUNS]: {
      runs: [
        { taskId: STORED.taskId, task: STORED, windowKey: 'manual:one', at: 1, status: 'claimed' },
        {
          taskId: STORED.taskId,
          task: STORED,
          windowKey: 'manual:one',
          at: 0,
          status: 'succeeded',
        },
      ],
    },
  });

  const snapshot = await loadAutomation(bridge);
  expect(snapshot.runs).toHaveLength(1);
  expect(snapshot.runs[0]?.status).toBe('succeeded');
});

describe('新建时现造的标识', () => {
  /**
   * **它是文件名，因此非法即整条存不进去。** 宿主 `store.ts` 的 `assertId` 用的就是
   * 这条正则；界面这边造一个它拒的串出来，用户看到的是一条指着他从没填过的东西的错。
   */
  it('无论造多少个，都落在宿主认得的那个字符集里', () => {
    const ids = Array.from({ length: 200 }, () => newAutomationTaskId());

    expect(ids.filter((id) => !AUTOMATION_TASK_ID.test(id))).toEqual([]);
  });

  /**
   * **同一毫秒里造两个也不许撞。** 标识就是文件名，而 `writeTask` 是无条件覆盖：
   * 撞一次就是静默地毁掉另一条任务，盘上、界面上、日志里都不会有一个字。
   */
  it('同一时刻连造两个不相等', () => {
    const ids = new Set(Array.from({ length: 500 }, () => newAutomationTaskId(MAR1_0930_SHANGHAI)));

    expect(ids.size).toBeGreaterThan(400);
  });

  /** **随机那一截若吐出非法字符，整个标识仍然得是合法的**——这一条守的是拼装那一步。 */
  it('随机那一截也逃不掉字符集这一关', () => {
    expect(AUTOMATION_TASK_ID.test(newAutomationTaskId(MAR1_0930_SHANGHAI, () => 'ffff'))).toBe(
      true,
    );
  });
});

describe('一份落盘的任务 → 一份编辑得动的载荷', () => {
  it('列表用不到的那几格一格不少地读回来', () => {
    expect(asAutomationTaskFields(STORED)).toEqual(FIELDS);
  });

  /**
   * **间隔触发的相位锚点必须原样读回来**：列表那一份（`AutomationTaskView`）没有它，
   * 而 `AutomationTriggerFields` 上它是必填项。
   *
   * （保存时它会被 `nextAnchorEpochMs` 重新吸附到"周期整数倍"那张 UTC 网格上，
   * 窗口序列不变——那是 `automation-time.ts` 的裁决，不是这一层的事。）
   */
  it('间隔触发连相位锚点一起读回来', () => {
    const fields = asAutomationTaskFields({
      ...STORED,
      trigger: { kind: 'interval', every: 30, unit: 'minutes', anchorEpochMs: MAR1_0930_SHANGHAI },
    });

    expect(fields?.trigger).toEqual({
      kind: 'interval',
      every: 30,
      unit: 'minutes',
      anchorEpochMs: MAR1_0930_SHANGHAI,
    });
  });

  /**
   * **认不出来就交不出草稿**，而不是替它挑一档缺省。
   *
   * 列表那一侧对 `approvedMode` 是宽的（认不出退回 `read-only`），因为它只负责显示；
   * 这一侧要把结果写回文档，一次"宽容"就是把用户文件里的一格悄悄改掉。
   */
  it('权限档认不出来时整条交不出来，不悄悄换一档', () => {
    expect(asAutomationTaskFields({ ...STORED, approvedMode: 'danger-full-access' })).toBeNull();
  });

  it('触发形态认不出来时同样交不出来', () => {
    expect(asAutomationTaskFields({ ...STORED, trigger: { kind: 'cron' } })).toBeNull();
  });

  /** 宽限窗缺席时同样交不出来：那个缺省的主人是宿主，界面再写一份就是第二个真相源。 */
  it('宽限窗不是数时交不出来，不在界面上补一个缺省', () => {
    expect(asAutomationTaskFields({ ...STORED, graceSeconds: null })).toBeNull();
  });
});

describe('三条方法各自发什么、收什么', () => {
  it('立即运行只提交任务标识，不发送可能过期的列表快照', async () => {
    const bridge = bridgeAnswering({
      [AUTOMATION_RUN]: { submitted: true, windowKey: 'manual:one' },
    });
    expect(await runAutomationTask(bridge, 'daily-report')).toBe('manual:one');
    expect(bridge.calls).toEqual([{ method: AUTOMATION_RUN, params: { taskId: 'daily-report' } }]);
  });
  it('打开一条走 automation.read，且剥掉外面那两层', async () => {
    const bridge = bridgeAnswering({
      [AUTOMATION_READ]: {
        scheduler: { state: 'unavailable' },
        task: { task: STORED, nextRun: {} },
      },
    });

    const fields = await readAutomationTask(bridge, 'daily-report');

    expect(fields).toEqual(FIELDS);
    expect(bridge.calls).toEqual([{ method: AUTOMATION_READ, params: { taskId: 'daily-report' } }]);
  });

  /** 读不出来**必须抛**：拿一份空草稿把用户的文档盖掉，比当场报错糟得多。 */
  it('回执读不出来时抛，不交一份空草稿出去', async () => {
    const bridge = bridgeAnswering({ [AUTOMATION_READ]: { task: { task: { name: '坏的' } } } });

    await expect(readAutomationTask(bridge, 'daily-report')).rejects.toThrow();
  });

  /**
   * **标识由调用方补上**：编辑页的载荷里没有它（文件名就是标识），因此这一层必须
   * 把它拼进 `task` 里——漏了的话宿主 `assertId` 拒收，而错误指向的字段界面上不存在。
   */
  it('保存时把标识拼进 task 里一起发出去', async () => {
    const bridge = bridgeAnswering({
      [AUTOMATION_SAVE]: { scheduler: {}, task: { task: STORED, nextRun: {} } },
    });

    await saveAutomationTask(bridge, 'daily-report', FIELDS);

    expect(bridge.calls).toEqual([
      { method: AUTOMATION_SAVE, params: { task: { taskId: 'daily-report', ...FIELDS } } },
    ]);
  });

  /**
   * **回执是落盘后那一份，不是递进去那一份。**
   *
   * 存储层会补齐缺省、把时区落回盘上；拿本地那份继续画的话，屏幕与文件从这一刻起
   * 就不是同一样东西，而分歧要等到用户下次打开才现形。
   */
  it('保存交回来的是落盘后那一份，不是递进去的那份', async () => {
    const landed = { ...STORED, timeZone: 'UTC', graceSeconds: 600 };
    const bridge = bridgeAnswering({
      [AUTOMATION_SAVE]: { scheduler: {}, task: { task: landed, nextRun: {} } },
    });

    const saved = await saveAutomationTask(bridge, 'daily-report', FIELDS);

    expect([saved?.timeZone, saved?.graceSeconds]).toEqual(['UTC', 600]);
  });

  /** 回执读不出来时**不刷新表单**（交回 `null`），而不是抛——保存本身是成功了的。 */
  it('保存的回执读不出来时交回 null，不把一次成功说成失败', async () => {
    const bridge = bridgeAnswering({ [AUTOMATION_SAVE]: { scheduler: {} } });

    await expect(saveAutomationTask(bridge, 'daily-report', FIELDS)).resolves.toBeNull();
  });

  it('删除走 automation.delete，参数那一格叫 taskId', async () => {
    const bridge = bridgeAnswering({
      [AUTOMATION_DELETE]: { scheduler: {}, taskId: 'daily-report', deleted: true },
    });

    await deleteAutomationTask(bridge, 'daily-report');

    expect(bridge.calls).toEqual([
      { method: AUTOMATION_DELETE, params: { taskId: 'daily-report' } },
    ]);
  });
});
