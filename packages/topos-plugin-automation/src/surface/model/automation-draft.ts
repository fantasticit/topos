import { executionFields } from '../../execution-config.js';
/**
 * 定时任务编辑页的**纯逻辑那一半**：草稿形状、逐条校验、草稿 ↔ 任务载荷。
 *
 * ## 字段不是照抄任务文档，**就是任务文档那个类型**
 *
 * `AutomationTaskFields` 从前是一份手写的**声明镜像**，文件头自陈"这里是一份声明上的
 * 镜像，不是另一套模型"——理由是界面不得 `import @topos/host`（`.eslintrc.cjs` 明令，
 * 两者之间只有 JSON-RPC）。那条禁令没变，但那个类型已经不住在宿主里了：它在
 * `@topos/plugin-automation` 的 `.` 入口，而那一半是浏览器安全的（纯形状与纯判定，
 * 一行 `node:` 都没有，两道机检各挡一遍），界面引得动。
 *
 * 于是这里直接 `Omit<AutomationTask, 'taskId'>`。**少掉的正是 `taskId`**：文件名就是
 * 标识，正文里再写一份就有了两个真相来源，那是 `types.ts` 明写的裁决。触发形态、
 * 生效区间、宽限窗上下界、预批准的两档、周期与间隔那两个闭集，同样一个都不再另写——
 * 从前每一格都是一处会漂而没人会红的地方。
 *
 * > `modelProfileId` 与 `summon` **在宿主那侧已经有落点**：`AutomationTask` 上有这两格，
 * > `store.ts` 的 `taskFrom` 读它们（`readModelProfileId` / `readSummon`）、`documentOf`
 * > 写它们。技能不在此列——它按既有 mention 文法写进 `prompt`，那一格本来就是任务文档
 * > 的字段。
 *
 * ## 草稿里的数字是文本，不是数字，**这一半刻意不同构**
 *
 * `hour` / `minute` / `dayOfMonth` / `intervalEvery` / `graceSeconds` 在草稿里全是 `string`。
 * 这不是偷懒：数字输入框会把越界值**悄悄夹回**边界（`InputNumber` 的 `min`/`max`），
 * 于是用户敲进去的 `24` 变成 `23`，屏幕上没有任何一处说他填错了——而这正是本页要
 * 提供的反馈。留成文本，越界就报得出来。
 *
 * **因此 `AutomationDraft` 不换成真类型，换的只有交出去的那一份**（`AutomationTaskFields`）。
 * 草稿是"用户此刻敲进去的东西"，它本来就可以是非法的；载荷是"落盘的那一份"，它不能。
 *
 * ## 校验只看当前那一档
 *
 * 三种触发形态共用一份草稿，另外两档里必然留着上一次填的东西。把它们一起校验，
 * 用户会看到一条自己根本没在编辑的字段挡着保存，而那一格在屏幕上是隐藏的——
 * 一个找不到出口的死表单。
 */
import type { SummonRef } from '@topos/core/protocol';
import {
  AUTOMATION_APPROVED_MODES,
  AUTOMATION_CALENDAR_UNITS,
  AUTOMATION_INTERVAL_UNITS,
  AUTOMATION_TRIGGER_KINDS,
  DEFAULT_AUTOMATION_GRACE_SECONDS,
  MAX_AUTOMATION_GRACE_SECONDS,
  resolveLocalDateTime,
  type AutomationApprovedMode,
  type AutomationTask,
  type AutomationTrigger,
  type CalendarCadence,
  type Weekday,
} from '@topos/plugin-automation';

import { SANDBOX_MODE_LABELS } from '@topos/ui/shared/lib/sandbox-labels.js';
import {
  intervalPeriodMs,
  isRealLocalDate,
  isValidTimeZone,
  localDateTextOf,
  localFieldsOf,
  nextAnchorEpochMs,
} from './automation-time.js';

/**
 * 预先批准的两档。**转出插件包那一份，界面不另立一个闭集。**
 *
 * **「完全访问」不在其中，而且不是漏了。** 那一档不经沙箱接缝，沿途一个断言都不会响；
 * 而定时任务在无人值守时没有人能当场点头，因此它只能是此刻这个人为某一次提交做的决定。
 * 任务文档的解析层已经拒了它——**界面不许把它列进选项**：列出来再报错，
 * 等于先给一个承诺再收回。而这句话只有在两处是同一个闭集时才成立：各写一份的话，
 * 界面某天多列一档、解析层照拒，用户得到的正是"先给一个承诺再收回"。
 */
export { AUTOMATION_APPROVED_MODES, type AutomationApprovedMode };

/**
 * 这两档在界面上的名字。**引 `sandbox-labels.ts` 那张表，这里一个字都不另写。**
 *
 * 同一个档位此前在三处各有一个名字（输入框的盾牌菜单、这一页、列表卡片），
 * 而定时任务这两处恰好是其中两处。理由与最终定的那两个词写在那张表上。
 */
export const AUTOMATION_APPROVED_MODE_LABELS: Record<AutomationApprovedMode, string> = {
  'read-only': SANDBOX_MODE_LABELS['read-only'],
  'workspace-write': SANDBOX_MODE_LABELS['workspace-write'],
};

/**
 * 这一格的**字段名**。编辑页与列表卡片共用同一个词，同样只有这一份。
 *
 * 编辑页原先叫「预先批准的权限范围」、卡片叫「执行权限」。取后者：它最短，且不含
 * 「预先批准」这种只有实现者才分得清的限定——「在无人看管时能做到哪一步」这件事
 * 由下面那一句说明去说，不靠字段名去说。
 */
export const AUTOMATION_APPROVED_MODE_FIELD = '执行权限';

/**
 * 两档的**档位名与说明**。档位名引 {@link AUTOMATION_APPROVED_MODE_LABELS}，不在这里另写。
 *
 * 说明写的是"这个档位允许这条任务在无人看管时做什么"，不是内部标识的直译
 * （`control/rules/user-facing-copy.md`）。
 *
 * **可写那一档的说明刻意与别处对 `workspace-write` 的描述不同。** 桌面交互档下
 * 它放行的是整个主目录（`node/writable-roots.ts` 非 Windows 返回 `[homedir]`），
 * 而自动化运行**已经被收窄**成"工作区 + 临时区"（core 的 `narrowPolicyForUnattended`）。
 * 照抄那一份会把一句已经不成立的话摆到用户眼前，而这一格恰恰是用户唯一一次
 * 判断"让它在无人看管时能做到哪一步"的机会。
 */
export const AUTOMATION_APPROVED_MODE_OPTIONS: readonly {
  readonly value: AutomationApprovedMode;
  readonly label: string;
  readonly detail: string;
}[] = [
  {
    value: 'read-only',
    label: AUTOMATION_APPROVED_MODE_LABELS['read-only'],
    /*
     * **指路那一句里的档位名也引常量**：写死一份的话，改一次档位名这句话就会指向
     * 一个屏幕上不存在的选项，而 `control/rules/user-facing-copy.md` 明写指路必须指到真实位置。
     *
     * ## 这句话此前是"一个文件都不会被动"，而那已经不成立了
     *
     * 只读的运行有**交付落点**：组合根把工作区里的成果与草稿两个目录作为只读档的额外
     * 可写根交给任务本身那一次运行与它的派生运行（团队成员 / 子代理），见
     * `@topos/core/deploy` 的 `ensureRunWritableRoots`；`narrowPolicyForUnattended` 只收掉
     * 工作区**之外**的那些——工作区里的这两个留着。主目录不在只读档里
     * （`topos-readonly-write-boundary`）。
     *
     * ## 正文没有反过来说过头
     *
     * 正文只承诺派生运行的成果进成果目录。修复之前任务本身那一次运行在只读档下可写根
     * 总数为 0，那时写"任务可以把成果写进成果目录"是假的；修复之后它成立了，正文仍只说
     * 派生运行那一半——少说不是假话。是否把任务本身那一半补进正文是一次界面文字改动，
     * 记在 `topos-readonly-write-boundary` 的后续里。
     *
     * ## "已有文件不会被改"也要限定范围
     *
     * 那两个目录里可能**已经躺着上几轮的产物**，而派生运行对它们有完整的写与删：
     * `artifact_publish` 是覆盖写（同名即盖），`extraWritableRoots` 同时是 `Bash` 的
     * 可写根（`run-wiring.ts` 上记着"只读的成员，它的 `rm` 够得着……"）。所以能承诺的
     * 是**那两个目录之外**的已有文件不会被动——那才是用户真正在意的那一半（他的项目文件）。
     *
     * **正文里必须把两个都排除掉，不能只排成果目录。** 落点是
     * `[outputDirnameOf(...), draftsDirnameOf(...)]` 两个；草稿目录同样进 `extraWritableRoots`、
     * 同样够得着 `Bash` 的 `rm`（`member.ts` 那段更是明写"整个草稿目录捞不回来"）。
     * 只排一个的失败场景很具体：用户把自己的写作项目选成工作区、根下正好有 `drafts/`，
     * 而界面刚向他保证过那里的文件不会被动。
     *
     * ## 用词按术语表，且不许漏掉一条路
     *
     * 「团队成员」与「子代理」是这个产品既有的说法（`active-dock.ts` 的
     * `DOCK_KIND_LABELS`、`control/rules/user-facing-copy.md` 的术语表），不新造"协作成员"。
     * 而拿得到落点的是**两种派生运行**——只派子代理、完全不组团的任务一样交得出成果，
     * 只说"交给团队成员"会让人以为必须先建一支团队。
     */
    detail:
      '任务运行时不能修改或删除工作区里已有的文件（成果目录与草稿目录除外），也不能写入工作区以外的任何位置，这类操作会被拒绝。' +
      '它可以读取文件与查询信息；若它把工作交给团队成员或子代理，他们产出的成果会存入工作区的成果目录，同名的旧成果会被覆盖。' +
      `若这条任务需要自己新建或改动文件，请改选「${AUTOMATION_APPROVED_MODE_LABELS['workspace-write']}」。`,
  },
  {
    value: 'workspace-write',
    label: AUTOMATION_APPROVED_MODE_LABELS['workspace-write'],
    detail:
      '除读取外，任务还可以在它所选的工作区目录与系统临时目录中新建和修改文件。这两处以外的位置（包括您的主目录）一律不可写入，批量删除操作始终会被拒绝。',
  },
];

/** 周期那一档的三种节律。**转出插件包那一份**，三个闭集一个都不在这里另写。 */
export { AUTOMATION_CALENDAR_UNITS, AUTOMATION_INTERVAL_UNITS, AUTOMATION_TRIGGER_KINDS };
export type AutomationCalendarUnit = (typeof AUTOMATION_CALENDAR_UNITS)[number];
/** 间隔那一档只有分钟与小时：秒级间隔比调度 tick 还短，"每 N 天"该用周期那一档。 */
export type AutomationIntervalUnit = (typeof AUTOMATION_INTERVAL_UNITS)[number];
export type AutomationTriggerKind = (typeof AUTOMATION_TRIGGER_KINDS)[number];

/**
 * 与 `schedule.ts` 的 `assertValidTrigger` 同一个上界；本层松一格就会出现"存得进去、
 * 跑起来抛错"。
 *
 * **它是这个文件里唯一一个抄来的「有人挑的数」**，如实记：插件包那一侧把 `100_000`
 * 直接写在 `assertValidTrigger` 里，没有导出成常量，而那个包不在本轮的改动范围内。
 * 宽限窗那两个数（缺省 300 秒、上界一天）已经不必抄了，直接引
 * `DEFAULT_AUTOMATION_GRACE_SECONDS` / `MAX_AUTOMATION_GRACE_SECONDS`。
 *
 * ## 「唯一」限定在哪，以及为什么下面那三组不算
 *
 * 这句话从前写的是「这个文件里唯一还手抄着的数」，**而那是假的**：同一个文件的
 * `collectTriggerIssues` 与 `collectCadenceIssues` 还手写着三组——小时 `[0, 23]`、
 * 分钟 `[0, 59]`、每月的日期 `[1, 31]`。一句宣布某种坏事已经不存在的注释，本身正是
 * 它要防的那种假话，所以这里把限定条件写出来，而不是删掉这句话。
 *
 * 三组仍然留在原地，判据是**这个数是谁定的**：
 *
 *  - `100_000` 是**有人挑的**。挑它的是插件包，而它明天可以挑另一个；两侧漂开的那天
 *    不会有任何一处报错，用户看到的是"这里填得下、保存完却跑不起来"。这才是"抄一份"
 *    的风险所在。
 *  - `0…23` / `0…59` / `1…31` **不是谁挑的，是钟面与月历本身**。插件包那一侧确实写着
 *    同样三组（`task-doc.ts` 的 `readIntegerWithin`），但它们没有"改成别的"这种可能；
 *    真被改了，那边先坏掉的是它自己，不是这两层之间的一致性。
 *
 * 把后三组也收成导入常量，代价是往插件包的公开面上加三个只为表达常识而存在的名字，
 * 换回来的风险是零。**判据不是"这个数在别处也出现过"，是"别处那一份改得动吗"。**
 */
const MAX_INTERVAL_EVERY = 100_000;

/**
 * 编辑页上的一份草稿。**扁平**——除了召唤那一格（它本来就是 `kind` + `id` 一对），
 * 全是标量。三种触发形态共用 `hour` / `minute`：切页签时用户已经填的时刻不该丢。
 */
export interface AutomationDraft {
  readonly execution?: AutomationTask['execution'];
  readonly precheck?: AutomationTask['precheck'];
  readonly binding?: AutomationTask['binding'];
  readonly deliveryTarget?: string | undefined;
  readonly name: string;
  /** 工作区可选。**空串即不绑定**，与"点名了一个不存在的工作区"是两回事。 */
  readonly workspaceId: string;
  readonly prompt: string;
  /** 空串即不指定，交给宿主用它的缺省档案。 */
  readonly modelProfileId: string;
  readonly summon: SummonRef | null;
  /**
   * 收 `string` 而不是那两档的联合类型：一份手工改过的任务文档可能带着别的值
   * （`danger-full-access` 就是最要紧的那一个），界面要能把它显示出来并当场报错，
   * 而不是在类型层面假装它不可能存在。
   */
  readonly approvedMode: string;
  /** 「允许读取网页」。缺省关；打开再保存原样带回，与 `enabled` 同一个理由。 */
  readonly networkRead: boolean;
  /**
   * 启用与否。**编辑页上有这一格**（列表卡片上也有一个），而它同时必须原样带回：
   * 一次改名把用户在列表上打开的任务悄悄关掉，是没有任何提示的数据损失。
   */
  readonly enabled: boolean;
  readonly timeZone: string;
  readonly graceSeconds: string;
  /** 生效区间两端。**留空即那一端不设限**。 */
  readonly fromDate: string;
  readonly untilDate: string;
  readonly triggerKind: AutomationTriggerKind;
  readonly calendarUnit: AutomationCalendarUnit;
  /** 0 = 周日 … 6 = 周六，与 `Date` 的 `getUTCDay()` 同一编号。 */
  readonly weekday: number;
  readonly dayOfMonth: string;
  readonly hour: string;
  readonly minute: string;
  readonly intervalEvery: string;
  readonly intervalUnit: AutomationIntervalUnit;
  readonly onceDate: string;
}

export function emptyAutomationDraft(timeZone: string): AutomationDraft {
  return {
    name: '',
    workspaceId: '',
    prompt: '',
    modelProfileId: '',
    deliveryTarget: '',
    summon: null,
    // 缺省取最窄的一档，与 `readApprovedMode` 的 `undefined → 'read-only'` 同一个决定。
    approvedMode: 'read-only',
    networkRead: false,
    /*
     * **新建缺省启用，这与存储层的 fail-closed 不是同一件事。**
     *
     * `store.ts` 那条（缺 `enabled` 视为未启用）判的是**一份没写明要启用的文档**——
     * 沉默不该被读成"让它在无人值守时跑起来"，那条裁决是对的，别去改它。而这里判的是
     * 另一件事：用户在编辑页上填完一张表、按下了保存。那是一个明确的动作，且
     * `automationTaskOf` 交出去的载荷里 `enabled` 永远显式带着一个值（真或假），
     * 存储层那条缺省根本轮不到它。
     *
     * 缺省关掉的代价是：新建出来的每一条任务都停着，而"再去哪里把它打开"是用户猜不到的
     * 第二步。缺省打开的代价则被两处兜住——这一格就摆在他眼前（要停用当场拨得回去），
     * 而这条任务在无人看管时做得到什么另有一格（预批准的权限范围，缺省仍是最窄的只读）。
     */
    enabled: true,
    timeZone,
    graceSeconds: String(DEFAULT_AUTOMATION_GRACE_SECONDS),
    fromDate: '',
    untilDate: '',
    triggerKind: 'calendar',
    calendarUnit: 'daily',
    weekday: 1,
    dayOfMonth: '1',
    hour: '9',
    minute: '0',
    intervalEvery: '30',
    intervalUnit: 'minutes',
    onceDate: '',
  };
}

export type AutomationIssueField =
  | 'execution'
  | 'name'
  | 'prompt'
  | 'approvedMode'
  | 'weekday'
  | 'dayOfMonth'
  | 'onceDate'
  | 'hour'
  | 'minute'
  | 'intervalEvery'
  | 'fromDate'
  | 'untilDate'
  | 'effectiveRange'
  | 'timeZone'
  | 'graceSeconds';

export interface AutomationIssue {
  readonly field: AutomationIssueField;
  readonly message: string;
}

const isBlank = (text: string): boolean => text.trim() === '';

/** 整数且落在闭区间内。空串、小数、`1e3`、`0x10` 一律不算——`Number` 认得它们，用户不认得。 */
function integerWithin(text: string, min: number, max: number): number | null {
  if (!/^-?\d+$/.test(text.trim())) {
    return null;
  }
  const value = Number(text.trim());
  return value >= min && value <= max ? value : null;
}

/**
 * 校验的**顺序就是屏幕上的顺序**。
 *
 * 这不是巧合而是要求：编辑页把每条反馈画在对应那一格旁边，两者的次序一旦漂开，
 * 用例里"报出来的问题与纯逻辑那一层逐条一致"就红——而那条用例守的正是
 * "界面不会自己少报一条或多报一条"。
 */
export function automationIssuesOf(draft: AutomationDraft): readonly AutomationIssue[] {
  const issues: AutomationIssue[] = [];
  const add = (field: AutomationIssueField, message: string): void => {
    issues.push({ field, message });
  };
  if (isBlank(draft.name)) {
    add('name', '请填写任务名称，它是这条任务在列表中的标识。');
  }
  if (isBlank(draft.prompt)) {
    add('prompt', '请填写提示词，它是这条任务每次运行时执行的内容。');
  }
  if (!AUTOMATION_APPROVED_MODES.some((mode) => mode === draft.approvedMode)) {
    add(
      'approvedMode',
      '这条任务当前的权限范围无法预先批准。定时任务在无人看管时运行，无法向您请求授权，请在上方重新选择一档。',
    );
  }
  try {
    executionFields({ ...draft });
  } catch {
    add('execution', '脚本或任务绑定无效，请检查相对路径、参数和超时。');
  }
  if (
    (draft.execution !== undefined ||
      draft.precheck !== undefined ||
      draft.binding?.kind === 'existing') &&
    isBlank(draft.workspaceId)
  ) {
    add('execution', '请先选择工作区，再配置脚本或绑定已有任务。');
  }
  collectTriggerIssues(draft, add);
  collectRangeIssues(draft, add);
  if (!isValidTimeZone(draft.timeZone)) {
    add('timeZone', '请从列表中选择一个时区，它决定这条任务按哪里的时间执行。');
  }
  if (integerWithin(draft.graceSeconds, 0, MAX_AUTOMATION_GRACE_SECONDS) === null) {
    add('graceSeconds', `请填写 0 到 ${MAX_AUTOMATION_GRACE_SECONDS} 之间的整秒数。`);
  }
  return issues;
}

type AddIssue = (field: AutomationIssueField, message: string) => void;

function collectTriggerIssues(draft: AutomationDraft, add: AddIssue): void {
  if (draft.triggerKind === 'webhook') {
    return;
  }
  if (draft.triggerKind === 'interval') {
    if (integerWithin(draft.intervalEvery, 1, MAX_INTERVAL_EVERY) === null) {
      add('intervalEvery', `请填写 1 到 ${MAX_INTERVAL_EVERY} 之间的整数。`);
    }
    return;
  }
  if (draft.triggerKind === 'once') {
    if (!isRealLocalDate(draft.onceDate)) {
      add(
        'onceDate',
        draft.onceDate.trim() === ''
          ? '请在下方选择这条任务执行的日期。'
          : unreadableDateText('执行日期', draft.onceDate.trim()),
      );
    }
  }
  if (draft.triggerKind === 'calendar') {
    collectCadenceIssues(draft, add);
  }
  if (integerWithin(draft.hour, 0, 23) === null) {
    add('hour', '小时请填写 0 到 23 之间的整数。');
  }
  if (integerWithin(draft.minute, 0, 59) === null) {
    add('minute', '分钟请填写 0 到 59 之间的整数。');
  }
}

function collectCadenceIssues(draft: AutomationDraft, add: AddIssue): void {
  if (
    draft.calendarUnit === 'weekly' &&
    !(Number.isInteger(draft.weekday) && draft.weekday >= 0 && draft.weekday <= 6)
  ) {
    add('weekday', '请选择一周中的某一天。');
  }
  if (draft.calendarUnit === 'monthly' && integerWithin(draft.dayOfMonth, 1, 31) === null) {
    add('dayOfMonth', '请填写 1 到 31 之间的整数。没有这一天的月份将整月不执行。');
  }
}

/**
 * 认不出来的那个值**要在消息里说出来**。
 *
 * 日期三格用的是日期选择控件，而它只显示得出真实存在的日期——一份手工改坏的任务文档
 * （`2026-02-30`、或干脆是一段别的文字）在那一格里长得和"没填"一模一样。不把原值
 * 摆出来，用户看到的就是一条挡着保存、却指不出哪里不对的反馈。
 */
const unreadableDateText = (label: string, raw: string): string =>
  `${label}「${raw}」不是一个真实存在的日期，这条任务的配置文件可能被外部修改过。请在下方重新选择一个日期，或清空这一格。`;

function collectRangeIssues(draft: AutomationDraft, add: AddIssue): void {
  const from = draft.fromDate.trim();
  const until = draft.untilDate.trim();
  if (from !== '' && !isRealLocalDate(from)) {
    add('fromDate', unreadableDateText('起始日期', from));
  }
  if (until !== '' && !isRealLocalDate(until)) {
    add('untilDate', unreadableDateText('结束日期', until));
  }
  // `YYYY-MM-DD` 的字典序就是日期序，这里不需要再解析一次。
  if (isRealLocalDate(from) && isRealLocalDate(until) && from > until) {
    add('effectiveRange', '起始日期晚于结束日期，这条任务永远不会执行。请调换两者或清空其中一端。');
  }
}

/** 周期那一档的三种节律。**就是调度层那个类型**，不是长得一样的第二份。 */
export type AutomationCadenceFields = CalendarCadence;

/** 触发形态。同上——它与调度层是同一个类型，任务文档的 `trigger` 也是它。 */
export type AutomationTriggerFields = AutomationTrigger;

/**
 * 交给宿主的那一份。**就是任务文档那个类型，减掉 `taskId`**：标识由调用方给
 * （新建时它现造一个，编辑时它本来就有），正文里不写——文件名就是标识。
 *
 * 从前这里逐字段手抄了一份。抄出来的那份与真的那份漂开时**编译器一个字都不会说**
 * ——两侧之间只有 JSON-RPC，没有任何一处会把一份喂给另一份。`Omit` 之后漂不了：
 * 插件包往 `AutomationTask` 上加一格，这个文件当场编译不过，而那正是我们要的。
 */
export type AutomationTaskFields = Omit<AutomationTask, 'taskId'>;

/** 越界值在这一步已经不可能出现（`automationTaskOf` 先过 `automationIssuesOf`）。 */
const intOf = (text: string): number => Number(text.trim());

function triggerOf(draft: AutomationDraft, nowEpochMs: number): AutomationTriggerFields {
  if (draft.triggerKind === 'webhook') {
    return { kind: 'webhook' };
  }
  if (draft.triggerKind === 'interval') {
    const every = intOf(draft.intervalEvery);
    return {
      kind: 'interval',
      every,
      unit: draft.intervalUnit,
      anchorEpochMs: nextAnchorEpochMs(nowEpochMs, intervalPeriodMs(every, draft.intervalUnit)),
    };
  }
  const hour = intOf(draft.hour);
  const minute = intOf(draft.minute);
  if (draft.triggerKind === 'once') {
    const date = draft.onceDate.trim();
    /*
     * **本地民用时刻 → 绝对时刻只有一份实现，在插件包里。** 夏令时那两条裁决
     * （回拨取第一次、前拨顺移到跳变后的第一瞬）从前在 `automation-time.ts` 里
     * 重写了一遍，而行为漂开时没有任何一处会响。
     *
     * `resolveLocalDateTime` 在日期不合法时**抛错**，因此这里必须先判一次：校验
     * 已经保证这一天存在（`automationTaskOf` 先过 `automationIssuesOf`），这一支
     * 只是让"不合法"有个确定的去处，不是一条容错分支。
     */
    return {
      kind: 'once',
      atEpochMs: isRealLocalDate(date)
        ? resolveLocalDateTime(date, { hour, minute }, draft.timeZone).epochMs
        : nowEpochMs,
    };
  }
  return { kind: 'calendar', cadence: cadenceOf(draft), at: { hour, minute } };
}

/**
 * 一周里的那一天收口成 `Weekday`（0…6）。
 *
 * 校验层已经拒了越界值（`collectCadenceIssues`），`?? 0` 只是让类型收口——草稿那一格
 * 是 `number`（它得装得下一份手工改坏的文档里那个值），落盘那一格是闭集。
 */
const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const weekdayOf = (value: number): Weekday => WEEKDAYS.find((one) => one === value) ?? 0;

function cadenceOf(draft: AutomationDraft): AutomationCadenceFields {
  if (draft.calendarUnit === 'weekly') {
    return { unit: 'weekly', weekday: weekdayOf(draft.weekday) };
  }
  if (draft.calendarUnit === 'monthly') {
    return { unit: 'monthly', dayOfMonth: intOf(draft.dayOfMonth) };
  }
  return { unit: 'daily' };
}

const textOrNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/**
 * 草稿 → 载荷。**挑得出毛病就交不出东西**（返回 `null`）：让宿主替界面做输入校验，
 * 用户看到的会是一条来自远处的错，而它指不出是哪一格。
 */
export function automationTaskOf(
  draft: AutomationDraft,
  nowEpochMs: number,
): AutomationTaskFields | null {
  if (automationIssuesOf(draft).length > 0) {
    return null;
  }
  const mode = AUTOMATION_APPROVED_MODES.find((one) => one === draft.approvedMode);
  if (mode === undefined) {
    return null;
  }
  const workspaceId = draft.workspaceId.trim();
  const modelProfileId = draft.modelProfileId.trim();
  return {
    ...executionFields({ ...draft }),
    name: draft.name.trim(),
    enabled: draft.enabled,
    // 没选的那几格**不带这个键**：空串在宿主那边是"点名了一个不存在的东西"。
    ...(workspaceId === '' ? {} : { workspaceId }),
    prompt: draft.prompt,
    approvedMode: mode,
    networkRead: draft.networkRead,
    timeZone: draft.timeZone,
    graceSeconds: intOf(draft.graceSeconds),
    effectiveRange: {
      fromDate: textOrNull(draft.fromDate),
      untilDate: textOrNull(draft.untilDate),
    },
    trigger: triggerOf(draft, nowEpochMs),
    ...(modelProfileId === '' ? {} : { modelProfileId }),
    ...((draft.deliveryTarget ?? '') === '' ? {} : { deliveryTarget: draft.deliveryTarget }),
    ...(draft.summon === null ? {} : { summon: draft.summon }),
  };
}

/**
 * 载荷 → 草稿：打开一条已有的任务。
 *
 * **打开再保存一次，交出去的东西必须一字不差**——少了这条，"编辑"会变成一次静默的
 * 数据损失：用户改了名称，另外七格被一份转换不全的草稿悄悄改写。
 */
export function automationDraftOf(task: AutomationTaskFields): AutomationDraft {
  return {
    ...emptyAutomationDraft(task.timeZone),
    ...executionFields({ ...task }),
    name: task.name,
    enabled: task.enabled,
    workspaceId: task.workspaceId ?? '',
    prompt: task.prompt,
    modelProfileId: task.modelProfileId ?? '',
    deliveryTarget: task.deliveryTarget ?? '',
    summon: task.summon ?? null,
    approvedMode: task.approvedMode,
    networkRead: task.networkRead,
    graceSeconds: String(task.graceSeconds),
    fromDate: task.effectiveRange.fromDate ?? '',
    untilDate: task.effectiveRange.untilDate ?? '',
    ...triggerDraftOf(task.trigger, task.timeZone),
  };
}

function triggerDraftOf(
  trigger: AutomationTriggerFields,
  timeZone: string,
): Partial<AutomationDraft> {
  if (trigger.kind === 'webhook') {
    return { triggerKind: 'webhook' };
  }
  if (trigger.kind === 'interval') {
    return {
      triggerKind: 'interval',
      intervalEvery: String(trigger.every),
      intervalUnit: trigger.unit,
    };
  }
  if (trigger.kind === 'once') {
    // 绝对时刻在这里还原成本地时刻——文件负责说得准，界面负责把它显示成人话。
    const fields = localFieldsOf(trigger.atEpochMs, timeZone);
    return {
      triggerKind: 'once',
      onceDate: localDateTextOf(fields),
      hour: String(fields.hour),
      minute: String(fields.minute),
    };
  }
  return {
    triggerKind: 'calendar',
    hour: String(trigger.at.hour),
    minute: String(trigger.at.minute),
    calendarUnit: trigger.cadence.unit,
    ...(trigger.cadence.unit === 'weekly' ? { weekday: trigger.cadence.weekday } : {}),
    ...(trigger.cadence.unit === 'monthly'
      ? { dayOfMonth: String(trigger.cadence.dayOfMonth) }
      : {}),
  };
}
