// @vitest-environment jsdom
/**
 * 定时任务的新建 / 编辑 / 保存 / 删除**真的接上了没有**。
 *
 * 这一份从插件 Surface 打起，替身宿主是一个**真会记东西的存储层**（一个 `Map`），因此
 * "列表上多出来那一条"是真的多出来了，不是某个回调被调过。本仓有过实证：
 * `orphanJobsOf` 有实现、有用例、有导出，全仓零调用者——"函数被调过"证明不了接通。
 *
 * 四条线各自守着一个"改坏了不会有任何一处说话"的形态：
 *
 *  1. **新建**：标识由这一侧现造，且必须落在宿主认得的字符集里。
 *  2. **编辑**：草稿来自 `automation.read`，不是列表那一份——后者丢掉了 `prompt` /
 *     `graceSeconds` / `effectiveRange` / `anchorEpochMs`，"打开再保存一次"会静默地
 *     把用户文档里那四格改掉。
 *  3. **保存**：回执（落盘后那一份）交回编辑页刷新草稿。
 *  4. **删除**：先确认再删，且确认之前一个字节都不许动。
 *
 * 断言一律落在 `data-*`、宿主收到的参数、以及存储层里那份文档上，不断措辞。
 */
import { cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AUTOMATION_TASK_ID } from '@topos/plugin-automation/surface/data/automation-commands.js';
import { localTimeZone } from '@topos/plugin-automation/surface/model/automation-time.js';

import { createFakeHost } from './fake-app-host.js';
import { renderAutomationSurface } from './automation-surface-harness.js';

afterEach(cleanup);

/** 宿主今天的诚实答案：没有任何东西会执行这些任务。 */
const NO_SERVICE = {
  state: 'unavailable',
  detail: '当前版本尚未提供执行定时任务的后台服务。',
};

/**
 * 一条**完整**的任务文档：`prompt` / `graceSeconds` / `effectiveRange` 这三格是界面那张
 * 列表画不出来的（`AutomationTaskView` 上根本没有），因此它们正是"编辑走的是哪一份"
 * 唯一有区分力的判据。
 */
const STORED = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  workspaceId: 'ws-1',
  prompt: '汇总昨天的进展，并列出今天要盯的三件事。',
  approvedMode: 'workspace-write',
  timeZone: 'Asia/Shanghai',
  graceSeconds: 120,
  effectiveRange: { fromDate: '2026-03-01', untilDate: '2026-12-31' },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

/**
 * 盘上那份是**旧文档**（没有 `networkRead`，即「允许读取网页」为关）。界面交出去的载荷总是
 * 显式带着这一格，取值相同：真宿主的 `documentOf` 在它为关时不写出这一格，盘上仍是原样。
 */
const RESAVED = { ...STORED, networkRead: false };

const HALF_HOUR_MS = 30 * 60 * 1000;

/** 间隔触发那一档。**它的相位锚点不走"一字不差"那条判据**，理由见下面那条用例。 */
const EVERY_HALF_HOUR = {
  ...STORED,
  taskId: 'sweep',
  trigger: { kind: 'interval', every: 30, unit: 'minutes', anchorEpochMs: Date.UTC(2026, 2, 1) },
};

type Doc = Record<string, unknown>;

/**
 * 一个**真会记东西**的替身宿主。
 *
 * `onWrite` 是"存储层落盘时补齐 / 改写了什么"那一刀：真实的 `store.ts` 会补上缺省、
 * 把时区落回盘上，因此回执可以与递进去的那一份不一样。没有它，"回执交回去"这条
 * 裁决在用例里根本区分不出来——递进去和交回来一模一样时，交不交回去都看不出差别。
 */
function automationHost(seed: readonly Doc[] = [], onWrite: (doc: Doc) => Doc = (doc) => doc) {
  const tasks = new Map<string, Doc>(seed.map((doc) => [String(doc.taskId), doc]));
  const host = createFakeHost();
  const inner = host.call.bind(host);
  const rowOf = (task: Doc): Doc => ({ task, nextRun: { state: 'disabled' } });
  host.call = async (method, params) => {
    if (!method.startsWith('automation.')) {
      // 其余方法交还给通用替身，**由它自己记账**——两处都记会让调用清单里出现重影。
      return inner(method, params);
    }
    host.calls.push(params === undefined ? { method } : { method, params });
    const taskId = String(params?.taskId ?? '');
    if (method === 'automation.list') {
      return { scheduler: NO_SERVICE, tasks: [...tasks.values()].map(rowOf) };
    }
    if (method === 'automation.runs') {
      return { scheduler: NO_SERVICE, taskId, runs: [] };
    }
    if (method === 'automation.read') {
      const found = tasks.get(taskId);
      if (found === undefined) {
        throw new Error(`未找到名为「${taskId}」的定时任务。`);
      }
      return { scheduler: NO_SERVICE, task: rowOf(found) };
    }
    if (method === 'automation.save') {
      const landed = onWrite(params?.task as Doc);
      tasks.set(String(landed.taskId), landed);
      return { scheduler: NO_SERVICE, task: rowOf(landed) };
    }
    return { scheduler: NO_SERVICE, taskId, deleted: tasks.delete(taskId) };
  };
  return { host, tasks };
}

function open(host: ReturnType<typeof createFakeHost>) {
  return renderAutomationSurface(host);
}

const pick = (selector: string): HTMLElement =>
  document.querySelector(selector) as unknown as HTMLElement;

const valueOf = (selector: string): string =>
  (document.querySelector(selector) as HTMLInputElement | null)?.value ?? '';

/** 只发过一次 `automation.save` 的那份参数里的 `task`。 */
function savedDocs(host: ReturnType<typeof createFakeHost>): readonly Doc[] {
  return host.calls
    .filter((one) => one.method === 'automation.save')
    .map((one) => one.params?.task as Doc);
}

describe('从空态建出一条，列表上真的多出一条', () => {
  it('新建 → 填完 → 保存 → 那条任务在盘上、也在列表上，且字段与填的一致', async () => {
    const user = userEvent.setup();
    const { host, tasks } = automationHost();
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-empty="tasks"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-new]'));
    expect(pick('[data-automation-editor]')).not.toBeNull();
    await user.type(pick('[data-automation-name]'), '每日晨报');
    await user.type(pick('[data-automation-prompt]'), '汇总昨天的进展。');
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(tasks.size).toBe(1);
    });
    const [taskId, doc] = [...tasks.entries()][0] as [string, Doc];
    /*
     * **标识是现造的，而名称是中文——它派生不出来。** 造出来的东西必须落在宿主
     * `assertId` 认得的字符集里，否则用户看到的是一条指着他从没填过的字段的错。
     */
    expect(AUTOMATION_TASK_ID.test(taskId)).toBe(true);
    expect(doc).toEqual({
      taskId,
      name: '每日晨报',
      /*
       * **新建出来的任务是启用的。** 存储层那条 fail-closed（缺 `enabled` 视为未启用）
       * 管的是一份没写明的文档；这里是用户填完表按下了保存，载荷里这一格永远显式带着
       * 一个值，那条缺省轮不到它。缺省关掉的代价是每一条新建的任务都停着，而"再去哪里
       * 打开它"是用户猜不到的第二步。
       */
      enabled: true,
      prompt: '汇总昨天的进展。',
      approvedMode: 'read-only',
      networkRead: false,
      // **时区取的是宿主那个缺省的同一个读数**，界面不另猜一个。
      timeZone: localTimeZone(),
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    });

    await user.click(pick('[data-automation-close]'));
    await waitFor(() => {
      expect(pick(`[data-automation-task="${taskId}"]`)).not.toBeNull();
    });
  });

  /**
   * **这一条是本轮的判据：拨动那个开关，落盘那份文档真的跟着变。**
   *
   * 刻意先关再开，让这一下真的经过控件的两个方向——只断言那个缺省的话，一个"渲染得
   * 出来、拨得动、而值不往载荷里带"的开关照样能过。
   */
  it('新建 → 拨动启用这一格 → 保存，落盘那份文档真的是启用的', async () => {
    const user = userEvent.setup();
    const { host, tasks } = automationHost();
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-empty="tasks"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-new]'));
    await user.type(pick('[data-automation-name]'), '每日晨报');
    await user.type(pick('[data-automation-prompt]'), '汇总昨天的进展。');
    await user.click(pick('[data-automation-enabled-switch]'));
    expect(pick('[data-automation-enabled-switch]').getAttribute('aria-checked')).toBe('false');
    await user.click(pick('[data-automation-enabled-switch]'));
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(tasks.size).toBe(1);
    });
    const [doc] = [...tasks.values()] as [Doc];
    expect(doc.enabled).toBe(true);
  });

  /** 反过来那一下同样得落盘：**拨到停用再保存，盘上那份就是停用的**。 */
  it('新建时把它拨到停用再保存，落盘那份就是停用的', async () => {
    const user = userEvent.setup();
    const { host, tasks } = automationHost();
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-empty="tasks"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-new]'));
    await user.type(pick('[data-automation-name]'), '每日晨报');
    await user.type(pick('[data-automation-prompt]'), '汇总昨天的进展。');
    await user.click(pick('[data-automation-enabled-switch]'));
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(tasks.size).toBe(1);
    });
    const [doc] = [...tasks.values()] as [Doc];
    expect(doc.enabled).toBe(false);
  });

  /** 建不出来那颗按钮才置灰。**接上之后它必须是活的**，否则这条路整条走不通。 */
  it('接上宿主之后空态那颗新建按钮不再是停用的', async () => {
    const { host } = automationHost();
    open(host);

    await waitFor(() => {
      expect(pick('[data-automation-new]')?.hasAttribute('disabled')).toBe(false);
    });
  });
});

describe('编辑已有的一条：草稿必须来自 automation.read', () => {
  /**
   * **打开再保存一次，交出去的东西必须一字不差。**
   *
   * 这条用例是"编辑走的是哪一份"唯一有区分力的判据：列表那一份
   * （`asAutomationTasks` 解出的 `AutomationTaskView`）没有 `prompt`、没有
   * `graceSeconds`、没有 `effectiveRange`、间隔触发也没有 `anchorEpochMs`——
   * 拿它开草稿，这四格会被静默改掉，而屏幕上、盘上、日志里都不会有一个字。
   */
  it('打开一条已有的任务、什么都不改就保存，交出去的与盘上那份一字不差', async () => {
    const user = userEvent.setup();
    const { host } = automationHost([STORED]);
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-task="daily-report"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-edit="daily-report"]'));
    await waitFor(() => {
      expect(pick('[data-automation-editor]')).not.toBeNull();
    });
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(savedDocs(host).length).toBe(1);
    });
    expect(savedDocs(host)[0]).toEqual(RESAVED);
  });

  /**
   * 间隔触发那一档**不走"一字不差"**，而这不是这一层的缺口：
   * `automation-time.ts` 的 `nextAnchorEpochMs` 刻意把相位锚点吸附到"周期整数倍"
   * 那张 UTC 网格上，因此重存出来的锚点数值会变，**而窗口序列（`anchor + k × 周期`）
   * 仍是同一批时刻**，幂等键不变。
   *
   * 因此这里钉的是那条真正的不变量：**周期没变，网格就没变**。写成"一字不差"会把一条
   * 有论证的裁决判成 bug；写成什么都不断，则丢掉了这一档唯一要紧的那件事。
   */
  it('间隔触发重存之后仍落在同一张网格上，周期与单位一格不动', async () => {
    const user = userEvent.setup();
    const { host } = automationHost([EVERY_HALF_HOUR]);
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-task="sweep"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-edit="sweep"]'));
    await waitFor(() => {
      expect(pick('[data-automation-editor]')).not.toBeNull();
    });
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(savedDocs(host).length).toBe(1);
    });
    const trigger = savedDocs(host)[0]?.trigger as {
      every: number;
      unit: string;
      anchorEpochMs: number;
    };
    expect([trigger.every, trigger.unit, trigger.anchorEpochMs % HALF_HOUR_MS]).toEqual([
      30,
      'minutes',
      0,
    ]);
    // 其余各格仍然要一字不差——网格那条豁免只管锚点。
    expect({ ...savedDocs(host)[0], trigger: null }).toEqual({
      ...EVERY_HALF_HOUR,
      networkRead: false,
      trigger: null,
    });
  });

  it('打开一条走的是 automation.read，不是把列表那一份将就着用', async () => {
    const user = userEvent.setup();
    const { host } = automationHost([STORED]);
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-task="daily-report"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-edit="daily-report"]'));

    await waitFor(() => {
      expect(host.calls.filter((one) => one.method === 'automation.read')).toEqual([
        { method: 'automation.read', params: { taskId: 'daily-report' } },
      ]);
    });
  });
});

describe('列表上那个开关：read → 改一格 → save，一格都不许丢', () => {
  /**
   * **这一条是本轮第二个判据。**
   *
   * 列表那份视图（`asAutomationTasks` 解出的 `AutomationTaskView`）丢掉了
   * `prompt` / `graceSeconds` / `effectiveRange` / `anchorEpochMs`——拿它去 `save`，
   * 用户在列表上"顺手停一下"就把自己文档里那四格清空了，而屏幕上、盘上、日志里
   * 都不会有一个字。因此这一下必须先 `automation.read` 取回完整那一份。
   *
   * 判据是**落盘那份文档整份相等**，不是"`enabled` 变成了 false"：后者在丢字段的
   * 实现下照样是绿的。
   */
  it('在列表上停用一条已启用的任务，落盘那份除了这一格其余一格没丢', async () => {
    const user = userEvent.setup();
    const { host, tasks } = automationHost([STORED]);
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-task="daily-report"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-toggle="daily-report"]'));

    await waitFor(() => {
      expect(tasks.get('daily-report')?.enabled).toBe(false);
    });
    expect(tasks.get('daily-report')).toEqual({ ...RESAVED, enabled: false });
  });

  /** 停用完列表要跟着重取，否则屏幕上那一条还写着"已启用"，而盘上已经不是了。 */
  it('停用之后列表跟着重取，卡片上那一格也变了', async () => {
    const user = userEvent.setup();
    const { host } = automationHost([STORED]);
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-task="daily-report"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-toggle="daily-report"]'));

    await waitFor(() => {
      expect(
        pick('[data-automation-task="daily-report"]').getAttribute('data-automation-enabled'),
      ).toBe('false');
    });
  });

  /** 停用没成时**理由摆出来**，不吞；列表上那一条仍是它原来的样子。 */
  it('停用被拒时理由摆在屏幕上', async () => {
    const user = userEvent.setup();
    const { host, tasks } = automationHost([STORED]);
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'automation.save') {
        throw new Error('任务文档写入失败：磁盘空间不足。');
      }
      return inner(method, params);
    };
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-task="daily-report"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-toggle="daily-report"]'));

    await waitFor(() => {
      expect(pick('[data-automation-action-error]')?.textContent).toContain(
        '任务文档写入失败：磁盘空间不足。',
      );
    });
    expect(tasks.get('daily-report')).toEqual(STORED);
  });
});

describe('保存的回执是落盘后那一份，交回编辑页', () => {
  /**
   * 存储层补了一格、界面还显示旧的，用户下次打开会看到一个"凭空多出来的"值。
   * 这里让替身在落盘时把宽限窗改成 600——**交回去了，那一格就跟着变；没交回去，
   * 它还是 300**。
   */
  it('存储层改写过的那一格，保存之后表单上跟着变', async () => {
    const user = userEvent.setup();
    const { host } = automationHost([], (doc) => ({ ...doc, graceSeconds: 600 }));
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-empty="tasks"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-new]'));
    await user.type(pick('[data-automation-name]'), '每日晨报');
    await user.type(pick('[data-automation-prompt]'), '汇总昨天的进展。');
    expect(valueOf('[data-automation-grace]')).toBe('300');
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(valueOf('[data-automation-grace]')).toBe('600');
    });
  });

  /** **保存成功要说一句**，否则用户点完什么都看不见——但那句话不许说它要开始跑了。 */
  it('保存成功之后屏幕上有一处确认，且它不声称任务会开始运行', async () => {
    const user = userEvent.setup();
    const { host } = automationHost();
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-empty="tasks"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-new]'));
    await user.type(pick('[data-automation-name]'), '每日晨报');
    await user.type(pick('[data-automation-prompt]'), '汇总昨天的进展。');
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(pick('[data-automation-saved]')).not.toBeNull();
    });
    /*
     * 措辞不断（`topos/no-presentation-assertion`），但**这几个词一个都不许出现**：
     * 今天没有任何东西会执行这些任务，说"将运行 / 已启动 / 生效"就是造谎言。
     * 判据落在"有没有一句假话"，不落在"那句话怎么写"。
     */
    const said = pick('[data-automation-saved]')?.textContent ?? '';
    expect(['将运行', '已启动', '已生效', '开始运行'].filter((one) => said.includes(one))).toEqual(
      [],
    );
  });

  /** 保存被拒时**草稿原样留着**让用户改一格重试，且理由摆出来，不吞。 */
  it('保存被拒时编辑页不关，理由摆在屏幕上', async () => {
    const user = userEvent.setup();
    const { host } = automationHost();
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'automation.save') {
        throw new Error('任务文档写入失败：磁盘空间不足。');
      }
      return inner(method, params);
    };
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-empty="tasks"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-new]'));
    await user.type(pick('[data-automation-name]'), '每日晨报');
    await user.type(pick('[data-automation-prompt]'), '汇总昨天的进展。');
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(pick('[data-automation-save-error]')?.textContent).toContain(
        '任务文档写入失败：磁盘空间不足。',
      );
    });
    expect(pick('[data-automation-editor]')).not.toBeNull();
    expect(valueOf('[data-automation-name]')).toBe('每日晨报');
  });

  /**
   * **回执必须与它回执的那个动作在同一屏上。**
   *
   * 用户报的现象是"点了保存，屏幕上什么都不变"。查下来回执一直都生成着，只是画在
   * 整屏的最上方：编辑页那张表在 1440×900 下实测 1504px 高、保存钮在最底下，按下去的
   * 那一刻回执在屏幕外一千多像素处——**它存在，但没有任何人看得见**。
   *
   * 判据因此落在**位置关系**上，不落在文案上：那两段回执要与保存钮在同一个页脚里。
   * 把它们挪回页首，这两条当场红；而挪回去在既有的"有没有这一段"那种断言下一条都不红，
   * 那正是这个缺陷当初能活下来的原因。
   */
  it('保存成功那句回执与保存钮在同一个页脚里', async () => {
    const user = userEvent.setup();
    const { host } = automationHost();
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-empty="tasks"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-new]'));
    await user.type(pick('[data-automation-name]'), '每日晨报');
    await user.type(pick('[data-automation-prompt]'), '汇总昨天的进展。');
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(pick('[data-automation-saved]')).not.toBeNull();
    });
    const footer = pick('[data-automation-save]').closest('[data-automation-footer]');
    expect(footer).not.toBeNull();
    expect(footer?.contains(pick('[data-automation-saved]'))).toBe(true);
  });

  it('保存失败那句回执同样与保存钮在同一个页脚里', async () => {
    const user = userEvent.setup();
    const { host } = automationHost();
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'automation.save') {
        throw new Error('任务文档写入失败：磁盘空间不足。');
      }
      return inner(method, params);
    };
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-empty="tasks"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-new]'));
    await user.type(pick('[data-automation-name]'), '每日晨报');
    await user.type(pick('[data-automation-prompt]'), '汇总昨天的进展。');
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(pick('[data-automation-save-error]')).not.toBeNull();
    });
    const footer = pick('[data-automation-save]').closest('[data-automation-footer]');
    expect(footer?.contains(pick('[data-automation-save-error]'))).toBe(true);
  });

  /**
   * **失败压过成功。** 存成功一次、再失败一次，屏幕上不许还留着上一次那句"已保存"
   * ——留着的话用户会以为刚才那次失败无关紧要，而他的改动其实一个字都没落盘。
   */
  it('先成功后失败时，屏幕上只剩失败那一句', async () => {
    const user = userEvent.setup();
    const { host } = automationHost();
    const inner = host.call.bind(host);
    let reject = false;
    host.call = async (method, params) => {
      if (method === 'automation.save' && reject) {
        throw new Error('任务文档写入失败：磁盘空间不足。');
      }
      return inner(method, params);
    };
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-empty="tasks"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-new]'));
    await user.type(pick('[data-automation-name]'), '每日晨报');
    await user.type(pick('[data-automation-prompt]'), '汇总昨天的进展。');
    await user.click(pick('[data-automation-save]'));
    await waitFor(() => {
      expect(pick('[data-automation-saved]')).not.toBeNull();
    });

    reject = true;
    await user.type(pick('[data-automation-name]'), '（改一格）');
    await user.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(pick('[data-automation-save-error]')).not.toBeNull();
    });
    expect(pick('[data-automation-saved]')).toBeNull();
  });
});

describe('删除：先确认，再动手', () => {
  it('点删除只是问一句，问完之前盘上那条一个字节都没动', async () => {
    const user = userEvent.setup();
    const { host, tasks } = automationHost([STORED]);
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-task="daily-report"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-delete="daily-report"]'));

    expect(pick('[data-automation-delete-confirm="daily-report"]')).not.toBeNull();
    expect(host.calls.filter((one) => one.method === 'automation.delete')).toEqual([]);
    expect(tasks.size).toBe(1);
  });

  it('确认之后那条任务从盘上与列表上一起消失', async () => {
    const user = userEvent.setup();
    const { host, tasks } = automationHost([STORED]);
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-task="daily-report"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-delete="daily-report"]'));
    await user.click(pick('[data-automation-delete-confirm="daily-report"]'));

    await waitFor(() => {
      expect(tasks.size).toBe(0);
    });
    await waitFor(() => {
      expect(pick('[data-automation-task="daily-report"]')).toBeNull();
    });
  });

  it('改主意就撤回来，什么都不发生', async () => {
    const user = userEvent.setup();
    const { host, tasks } = automationHost([STORED]);
    open(host);
    await waitFor(() => {
      expect(pick('[data-automation-task="daily-report"]')).not.toBeNull();
    });

    await user.click(pick('[data-automation-delete="daily-report"]'));
    await user.click(pick('[data-automation-delete-keep="daily-report"]'));

    expect(pick('[data-automation-delete-confirm="daily-report"]')).toBeNull();
    expect(tasks.size).toBe(1);
  });
});
