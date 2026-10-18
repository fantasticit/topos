/**
 * 四件工具交给模型的**参数形状**。
 *
 * ## 一条判据贯穿本文件：**写不出来 > 写出来再报错**
 *
 * 后者要靠模型读懂一条错误、改对、再试一次；前者在采样那一层就把那个词排除掉了。
 * 于是 `trigger` 摆的是三个**变体**而不是一个自由对象（`design.md` §5.2），
 * `approvedMode` 摆的是两档枚举而不是一个字符串。
 *
 * ## 值域一律从 `../../types.js` 现取，不抄字面量
 *
 * 抄下来的那份与解析层漂开时**不报错**：模型照 schema 写出一个解析层不认的值，
 * 得到的是一条建不出来的任务，而 schema 上明明写着它合法。
 */
import type { ToolInputSchema } from '@topos/core';

import {
  AUTOMATION_APPROVED_MODES,
  AUTOMATION_CALENDAR_UNITS,
  AUTOMATION_INTERVAL_UNITS,
  DEFAULT_AUTOMATION_GRACE_SECONDS,
  MAX_AUTOMATION_GRACE_SECONDS,
} from '../../types.js';

/** 本地日 `YYYY-MM-DD`。**同时给 pattern 与 description**：只给描述模型会写别的格式。 */
const LOCAL_DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$';

const TIME_OF_DAY = {
  type: 'object',
  description: '本地时刻（24 小时制），按这条任务的 timeZone 解释。',
  properties: {
    hour: { type: 'integer', minimum: 0, maximum: 23 },
    minute: { type: 'integer', minimum: 0, maximum: 59 },
  },
  required: ['hour', 'minute'],
};

const CADENCE = {
  type: 'object',
  description:
    '重复的周期。daily 不需要别的字段；weekly 要 weekday（0 是周日，6 是周六），' +
    '一条任务只认一天，一周多天要建多条任务；' +
    'monthly 要 dayOfMonth（1 到 31，遇到没有那一天的月份自动跳过）。',
  properties: {
    unit: { type: 'string', enum: [...AUTOMATION_CALENDAR_UNITS] },
    weekday: { type: 'integer', minimum: 0, maximum: 6 },
    dayOfMonth: { type: 'integer', minimum: 1, maximum: 31 },
  },
  required: ['unit'],
};

/**
 * 三个触发变体。**这里没有 cron 那一格，模型也就写不出来。**
 *
 * 两条理由原样出自 `../../types.ts` 的文件头，复核成立：各家 cron 方言互不兼容，
 * 而**分歧不会报错**（同一串 `0 9 * * *` 在两个实现下是两个含义，只会在某一天以
 * 错误的时刻运行）；夏令时怎么算、固定间隔的相位从哪一刻起算，cron 表达不出来，
 * 而 `../../schedule.ts` 已经把这两件事想清楚了。
 *
 * 两处形状与落盘不同，**都是刻意的**：
 *
 *  - `interval` 不收 `anchorEpochMs`。相位锚点必须落在周期的整数倍网格上（否则一次
 *    改名重存就把整条时间线平移，跑过的窗口全部变成没跑过的新窗口），由工具算。
 *  - `once` 收的是本地日 + 本地时刻，不是 `atEpochMs`。模型手上没有"此刻是几号"这个
 *    事实的可靠来源，让它去算 epoch 毫秒等于请它猜；而这一步的换算规则（回拨取第一次、
 *    前拨顺移）本来就只有 `resolveLocalDateTime` 一份。
 */
export const AUTOMATION_TRIGGER_VARIANTS: readonly Record<string, unknown>[] = [
  {
    type: 'object',
    description: '按本地日历重复：每天 / 每周某一天 / 每月某一日的某个时刻。',
    properties: {
      kind: { type: 'string', const: 'calendar' },
      cadence: CADENCE,
      at: TIME_OF_DAY,
    },
    required: ['kind', 'cadence', 'at'],
  },
  {
    type: 'object',
    description: '按固定间隔重复：每 N 分钟或每 N 小时。起算时刻由系统确定，不需要也不能指定。',
    properties: {
      kind: { type: 'string', const: 'interval' },
      every: { type: 'integer', minimum: 1, maximum: 100000 },
      unit: { type: 'string', enum: [...AUTOMATION_INTERVAL_UNITS] },
    },
    required: ['kind', 'every', 'unit'],
  },
  {
    type: 'object',
    description: '在某个时刻只运行一次。跑过之后这条任务会自动停用。',
    properties: {
      kind: { type: 'string', const: 'once' },
      date: {
        type: 'string',
        pattern: LOCAL_DATE_PATTERN,
        description: '本地日期 YYYY-MM-DD。已过去的日期会让任务建成后一次都不运行。',
      },
      at: TIME_OF_DAY,
    },
    required: ['kind', 'date', 'at'],
  },
];

/**
 * 三种形态各一例，**每行一例**：说明里照抄就能用，`test/prompts.test.ts` 把它们逐行抠出来
 * 真的建一遍。`once` 的日期必须是占位——写死的日期总有一天会过期。
 */
const TRIGGER_EXAMPLES = [
  '{"kind":"calendar","cadence":{"unit":"daily"},"at":{"hour":9,"minute":30}}',
  '{"kind":"interval","every":5,"unit":"minutes"}',
  '{"kind":"once","date":"YYYY-MM-DD","at":{"hour":16,"minute":0}}',
].join('\n');

/**
 * 触发那一格。**`type` 与变体表缺一不可，两样各堵一个真出现过的坏结果。**
 *
 * 「不接受 cron」只在这一格说一次：它是这一格的值域约束，工具描述不再重复。
 *
 * ## `type: 'object'`：漏了它，模型会把这一格当成一段文本
 *
 * 这一格从前只有一句描述加一张变体表，**没有说过自己是什么类型**——全仓所有别的
 * 对象参数（`SUMMON` / `EFFECTIVE_RANGE` / `CADENCE` / `TIME_OF_DAY`）都写着
 * `type: 'object'`，只有它没有。产线上的后果是 `automation_create` 连着三次拒掉同一条
 * 任务，三次都报「「触发方式」必须是一个对象」，而模型自认为递的就是对象：它换了三种
 * 触发形态、换了键的顺序，**一次都没有改到点子上**，因为不对的不是形态而是类型。
 *
 * 一个没有 `type` 的属性，模型（以及沿途做 schema 转换的网关）拿它当字符串是完全讲得
 * 通的——JSON Schema 里省略 `type` 的语义是"什么类型都行"。于是"写不出来 > 写出来再
 * 报错"这条判据在这一格上一个字都没落地：那三个变体只描述了对象长什么样，没有一处说
 * **必须**是对象。
 *
 * ## `anyOf` 而不是 `oneOf`：语义在这里等价，兼容性不等价
 *
 * 三个变体的 `kind` 是互斥的 `const`，一个值不可能同时满足两个，因此"恰好命中一个"
 * 与"至少命中一个"在这一格上判出来的是同一件事。但**下游认不认得它们不一样**：
 * OpenAI 那条协议的结构化输出只接受 `anyOf`，`oneOf` 是明确不支持的关键字，而本仓的
 * 传输层把 schema **原样**塞进 `parameters`（`model/openai/request.ts` 的 `toolsOf`），
 * 沿途没有任何一处会把它翻译过去。同样的取舍下选那个两边都认得的写法。
 */
const TRIGGER = {
  type: 'object',
  description:
    '触发时间，三选一，必须是一个 JSON 对象（不是一段 JSON 文本，也不是数组）。三种形态各一例：\n' +
    `${TRIGGER_EXAMPLES}\n` +
    'once 的 date 换成实际日期。不接受 cron 表达式；三种形态表达不了的部分，告诉用户哪一部分表达不了。',
  anyOf: AUTOMATION_TRIGGER_VARIANTS,
};

const EFFECTIVE_RANGE = {
  type: 'object',
  description: '生效区间，闭区间，两端都是本地日 YYYY-MM-DD。不给即长期有效。',
  properties: {
    fromDate: { type: ['string', 'null'], pattern: LOCAL_DATE_PATTERN },
    untilDate: { type: ['string', 'null'], pattern: LOCAL_DATE_PATTERN },
  },
};

const SUMMON = {
  type: 'object',
  description:
    '到点时召唤哪一位 Agent 或哪一支 Agent 小队。不给即用默认 Agent。provider 与 id 取召唤目录里那一条的同名两栏。',
  properties: {
    provider: { type: 'string' },
    id: { type: 'string' },
  },
  required: ['provider', 'id'],
};

/**
 * 执行权限那一格。
 *
 * **缺省取最窄的一档**（`read-only`）：两档都给模型是产品决定（不给的话它建出来的
 * 任务能力弱于表单），但"没想清楚"与"想清楚了"必须在盘上分得开。
 *
 * **谁写下它，谁就不再受限了——上限仍由解析层守**（tasks 5.10）：这一格的值一旦落盘，
 * 到点那次运行拿到的就是它，没有人会在那时再确认一遍。真正堵死上界的是任务文档的
 * 解析层（`../../task-doc.ts` 的 `readApprovedMode`）：`danger-full-access` 在那里就被
 * 拒掉，因此**它压根不在下面这个枚举里，也不是漏了**——那一档不经沙箱接缝，而无人
 * 值守时没有人能当场点头。往这个枚举里加一档，解析层照样拒；把解析层放宽，才是真的
 * 拆掉了那道闸。
 */
const APPROVED_MODE_TEXT =
  '到点那次运行的执行权限。要写文件必须选 workspace-write，并在创建之前告诉用户。';

const APPROVED_MODE = {
  type: 'string',
  enum: [...AUTOMATION_APPROVED_MODES],
  description: `${APPROVED_MODE_TEXT}不给按 read-only 算。`,
};

/**
 * 新建与修改**各一张**可选格表。
 *
 * 从前两处共用一张，而那张表的每条说明都写着"不给按 X 算"——那只在新建时成立：
 * 修改时没给的那一格保持原样（`input.ts` 的 `taskFromToolInput`），不退回缺省。
 * 同一句话发给两种调用，必有一边是假的，所以两张表上的说明分开写、形状仍从同一组
 * 常量取（`test/node/tools-schema.test.ts` 守着两侧键一致）。
 */
const CREATE_OPTIONAL_FIELDS: Readonly<Record<string, unknown>> = {
  timeZone: {
    type: 'string',
    description: 'IANA 时区名（如 Asia/Shanghai）。不给用本机时区，并写进任务文件。',
  },
  approvedMode: APPROVED_MODE,
  enabled: {
    type: 'boolean',
    description: '是否启用。不给按停用算；停用的任务一次都不会执行，创建后要把这一点告诉用户。',
  },
  graceSeconds: {
    type: 'integer',
    minimum: 0,
    maximum: MAX_AUTOMATION_GRACE_SECONDS,
    description:
      `允许迟到多少秒仍算"到点"，不给按 ${DEFAULT_AUTOMATION_GRACE_SECONDS} 秒算。` +
      '迟到超过这个数的那一次不补跑，只留一条已跳过的记录。',
  },
  summon: SUMMON,
  modelProfileId: {
    type: 'string',
    description: '用哪个模型档案。不给即用默认档案。',
  },
  effectiveRange: EFFECTIVE_RANGE,
};

/** 修改侧：**没给的格保持原样**，因此每条说明只写这一格是什么，不写缺省。 */
const UPDATE_OPTIONAL_FIELDS: Readonly<Record<string, unknown>> = {
  timeZone: { type: 'string', description: 'IANA 时区名（如 Asia/Shanghai）。' },
  approvedMode: { ...APPROVED_MODE, description: APPROVED_MODE_TEXT },
  enabled: { type: 'boolean', description: '是否启用。设为 false 即停用，任务一次都不会执行。' },
  graceSeconds: {
    type: 'integer',
    minimum: 0,
    maximum: MAX_AUTOMATION_GRACE_SECONDS,
    description: '允许迟到多少秒仍算"到点"。迟到超过这个数的那一次不补跑，只留一条已跳过的记录。',
  },
  summon: {
    ...SUMMON,
    type: ['object', 'null'],
    description:
      '到点时召唤哪一位 Agent 或哪一支 Agent 小队，provider 与 id 取召唤目录里那一条的同名两栏。' +
      '给 null 即取消召唤。',
  },
  modelProfileId: {
    type: ['string', 'null'],
    description: '用哪个模型档案。给 null 即改回默认档案。',
  },
  effectiveRange: {
    ...EFFECTIVE_RANGE,
    type: ['object', 'null'],
    description: '生效区间，闭区间，两端都是本地日 YYYY-MM-DD。给 null 即改回长期有效。',
  },
};

const TASK_ID = {
  type: 'string',
  description:
    '这条任务的标识，同时也是它的文件名。用可读的短标识（例如 daily-digest），' +
    '只允许字母、数字与 . _ -，必须以字母或数字开头。',
};

/** 新建侧多一句重名规则：修改与删除按标识找已有的那一条，不存在重名一说。 */
const CREATE_TASK_ID = {
  ...TASK_ID,
  description: `${TASK_ID.description}重名不会覆盖，会直接失败；要改已有的那一条用 automation_update。`,
};

export const AUTOMATION_CREATE_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    taskId: CREATE_TASK_ID,
    name: { type: 'string', description: '给人看的任务名称。' },
    prompt: {
      type: 'string',
      description:
        '到点时这次运行收到的全部指令。运行开在一个全新会话里，那一刻没有人在场：' +
        '不要写"提醒我…"，不要提问，不要依赖当前这段对话的上下文。' +
        '写成一条自足、能自己产出可留存结果的指令，交代清楚读哪里、做什么判断、把结果留在哪里' +
        '（缺省的 read-only 权限下只能生成产物；写进其他文件需要 workspace-write），' +
        '以及什么情况算没有可报告的内容。写完自检：不了解这段对话的人照着它能否独立完成并留下结果。',
    },
    workspaceId: {
      type: 'string',
      description:
        '这条任务在哪个工作区里执行。必填：没有工作区的任务存得进去、每次到点都会失败。' +
        '不确定用哪一个就先问用户，不要自行挑选。',
    },
    trigger: TRIGGER,
    ...CREATE_OPTIONAL_FIELDS,
  },
  required: ['taskId', 'name', 'prompt', 'workspaceId', 'trigger'],
};

/**
 * 一次最多列几条。
 *
 * **二十条不是随手取的数**：一条任务在回执里占四行，二十条已经是八十行，再往上，
 * 回执末尾那两样（读不回来的几份、后台服务此刻的状态）就会被挤到模型读不到的地方——
 * 而后者正是这块能力最坏的失败方式唯一说得出口的地方。上界本身也必须有：一台机器上
 * 的任务条数没有任何结构性上界，而这份回执是原样进模型上下文的。
 *
 * 常量住在 schema 这一侧，因为**参数说明里要写出这个数**：写在别处再抄一份，抄的那份
 * 与真正的切片漂开时不会有任何一处报错，模型据说明以为自己拿到了全部。
 */
export const AUTOMATION_LIST_PAGE_SIZE = 20;

export const AUTOMATION_LIST_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    offset: {
      type: 'integer',
      minimum: 0,
      description:
        `从第几条开始列，0 起算，不给即从第一条开始。一次最多列 ${AUTOMATION_LIST_PAGE_SIZE} 条；` +
        '条数更多时回执会说明一共有多少条、还剩多少条没列，以及下一次该把这一格设成多少。',
    },
  },
};

export const AUTOMATION_UPDATE_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    taskId: { ...TASK_ID, description: '要修改哪一条。这一格不能改——换标识请新建再删除。' },
    name: { type: 'string' },
    prompt: { type: 'string', description: '同 automation_create 的 prompt，整格替换。' },
    workspaceId: { type: 'string' },
    trigger: TRIGGER,
    ...UPDATE_OPTIONAL_FIELDS,
  },
  required: ['taskId'],
};

export const AUTOMATION_DELETE_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: { taskId: { ...TASK_ID, description: '要删掉哪一条。删掉之后不可恢复。' } },
  required: ['taskId'],
};
