/**
 * 工具名 → 给人看的名字。
 *
 * `ask_user` 这种是**写给模型看的标识**，把它原样摆在转录里等于让用户读接口。
 * 但**认不出的一律原样显示**：硬造一个中文名比露出标识更糟——用户至少还能拿
 * 原名去搜，编出来的名字连查都没法查。
 */
const TOOL_LABELS: Readonly<Record<string, string>> = {
  conversation_read: '读取对话',
  agent_list_participants: '查看协作参与者',
  agent_post_message: '发布消息',
  agent_handoff: '交接任务',
  external_agent_list: '查看 Agent 运行时',
  external_agent_dispatch: '委派外部任务',
  external_agent_send: '追加外部指令',
  external_agent_inspect: '查看外部进展',
  external_agent_wait: '等待外部结果',
  external_agent_cancel: '停止外部任务',
  connector_send: '发送消息',
  ask_user: '向用户提问',
  Read: '读取文件',
  Write: '写入文件',
  Edit: '编辑文件',
  Bash: '执行命令',
  // Windows 上命令工具叫 `PowerShell`（`topos-windows-runnable` D-W1）。少这一条
  // 不报错，只是界面上原样显示英文工具名——那种降级没人会去查。
  PowerShell: '执行命令',
  BackgroundOutput: '查看后台进程',
  BackgroundKill: '终止后台进程',
  Glob: '按名字找文件',
  Grep: '搜索内容',
  Skill: '装载技能',
  skill_install: '安装技能',
  work_create: '任务列表',
  work_update: '任务列表',
  work_query: '任务列表',
  work_waive: '任务列表',
  blackboard_read: '读取黑板',
  blackboard_write: '写入黑板',
  team_start: '召集团队',
  team_create: '组建团队',
  expert_create: '新建 Agent',
  memory_write: '写入记忆',
  memory_search: '检索记忆',
  memory_update: '更新记忆',
  memory_remove: '删除记忆',
  artifact_draft: '创建草稿',
  artifact_publish: '产物交付',
  artifact_read: '取回产物',
  artifact_search: '检索产物',
  blob_read: '读取附件',
  image_describe: '理解图像',
  image_generate: '生成图像',
  desktop_pet_install: '安装桌面宠物',
  subagent_start: '派出 Agent',
  subagent_wait: '等待 Agent',
  subagent_experts: '查看可用 Agent',
  workflow_load: '装载流程',
  workflow_start: '启动流程',
  workflow_list: '查看可用流程',
  // 外观四件（`@topos/plugin-app-theme`）。缺这几条不报错，只是转录里冒出一行
  // `theme_apply`——而那正是这张表存在的理由。
  theme_list: '查看主题',
  theme_save: '新建主题',
  theme_apply: '切换主题',
  theme_typography: '调整排版',
  // 知识库四件（`@topos/plugin-wiki`）。缺这几条不报错，只是转录里冒出一行
  // `wiki_ingest`——而那正是这张表存在的理由。
  wiki_init: '建立知识库',
  wiki_ingest: '收录资料',
  wiki_organize: '整理知识库',
  wiki_status: '查看知识库',
  // 定时任务四件（`@topos/plugin-automation`）。缺这几条不报错，只是转录里冒出一行
  // `automation_create`——而那正是这张表存在的理由。
  automation_create: '新建定时任务',
  automation_list: '查看定时任务',
  automation_update: '修改定时任务',
  automation_delete: '删除定时任务',
};

/**
 * 一张措辞表的**查表动作**。`table[key]` 不许直接写，一处都不许。
 *
 * 这几张表都是对象字面量，因此**带着 `Object.prototype`**：`kind: "toString"` 查出来
 * 是一个函数，`?? 兜底` 不触发（函数不是 `undefined`），屏幕上于是出现
 * `function toString() { [native code] }`。而这几张表的键**全部来自不可信输入**——
 * 工具名由模型 / MCP 服务器给，`assignee` 与受阻分类在协议里明写是**不透明字符串**
 * （`protocol/work.ts`），`transcript-work.ts` 对后者零校验（`typeof === 'string'` 就收）。
 *
 * 一期刚给黑板游标做过同一类加固，理由逐字相同（"主题 / 分类是自由填的字符串"）。
 * 同一个仓库里同一类洞只堵一处说不过去，所以这里三张表一次堵完：判据是
 * `Object.hasOwn`，**自有键才算数**。
 */
function labelIn(table: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * 一次运行里发现的 MCP 工具没有静态中文名，但它的暴露名稳定携带服务器标识与
 * 远端工具名。保留这两个可检索标识，同时去掉只对协议有意义的双下划线前缀。
 */
export function mcpToolLabelOf(name: string): string | undefined {
  const prefix = 'mcp__';
  if (!name.startsWith(prefix)) {
    return undefined;
  }
  const separator = name.indexOf('__', prefix.length);
  if (separator === prefix.length || separator < 0 || separator + 2 === name.length) {
    return undefined;
  }
  return `MCP · ${name.slice(prefix.length, separator)} · ${name.slice(separator + 2)}`;
}

export function toolLabelOf(name: string): string {
  return labelIn(TOOL_LABELS, messageToolNameOf(name)) ?? mcpToolLabelOf(name) ?? name;
}

/** 只归一化平台专用桥接命名空间，不把第三方同名工具当作平台操作。 */
export function messageToolNameOf(name: string): string {
  const prefix = 'mcp__topos_conversation__';
  if (!name.startsWith(prefix)) {
    return name;
  }
  const tool = name.slice(prefix.length);
  return [
    'conversation_read',
    'agent_list_participants',
    'agent_post_message',
    'agent_handoff',
  ].includes(tool)
    ? tool
    : name;
}

// Windows 上命令工具叫 `PowerShell`（`topos-windows-runnable` D-W1）：
// 少列一个，那台机器上的命令输出会被当成 markdown 渲染。
const PLAIN_TOOL_OUTPUT = new Set(['Bash', 'PowerShell', 'Grep', 'Glob']);

/**
 * 终端类工具的输出是纯文本，不是 markdown。
 *
 * 丢进 Streamdown 会把 URL 渲成安全检查按钮、把 `200` 粘在芯片后面，
 * 而用户要看的就是那一截 stdout。
 */
export function toolDetailKindOf(name: unknown): 'markdown' | 'plain' {
  return typeof name === 'string' && PLAIN_TOOL_OUTPUT.has(name) ? 'plain' : 'markdown';
}

/** 任务列表那张卡的名字。它不是某个工具，是一整类过程。 */
export const TASK_LIST_LABEL = '任务列表';

/**
 * 一行过程**是哪一类事**。
 *
 * 一处定义，两个用途：卡片上那枚标签，以及**名字实在编不出来时的退路**。
 * 两者必须是同一个词——不是同一个词的话，同一行会同时出现「子代理」和另一个
 * 说法，用户读到的是两件事。
 *
 * 退路为什么不是行标识：子代理标识按协议是不透明串（`protocol/subagent.ts`
 * 明说不得从中解析出名称），成员的行标识里还裹着工作项标识。把它们摆到屏幕上
 * 就是这次要修的那个毛病本身（同款实测过两次：「等待专家 1391874d-…」）。
 * 一个说得清类别的词，比一串给模型看的字符强。
 */
export const PROCESS_KIND_LABELS: Readonly<Record<string, string>> = {
  subagent: '子代理',
  member: '成员',
  workflow: '流程',
};

/**
 * **谁在干**的标签。
 *
 * `self` 不标：那是缺省，处处标一遍等于处处没标。其余几类各自是一句用户真的需要
 * 知道的话——尤其 `job`：那是一件**正在后台跑着**的事，不标出来的话它和一条 agent
 * 顺手记下的清单项在屏幕上完全一样。
 *
 * 认不出的分类**原样显示**：`assignee` 在协议里是不透明字符串，将来长出新值时
 * 一个陌生的词比一个被吞掉的状态强得多。
 *
 * ## 为什么这里有**两套**键
 *
 * 运行时把 `subagent` / `member` 两支执行者改成了**带命名空间的信封**
 * （`topos-pluggable-core` D5：它们的实现搬去了 `@topos/plugin-subagent` /
 * `-team`，工作项那一块不再认识它们）。线上那个字段现在取的是**派发键**，
 * 于是新写入的项报 `topos.subagent` / `topos.team.member`。
 *
 * 裸的 `subagent` / `member` **必须留着**：`<ws>/work/` 里那些改造之前落盘的项
 * 仍然带着旧形状，重放它们时报出来的就是旧值。少了这两行的现象不是崩，是那些项的
 * 标签从"子代理"退回一个英文枚举——而那正是这张表存在的理由。
 *
 * ## 为什么住在这里，而不是 `TaskListCard.tsx`
 *
 * 这张表最初就长在 `TaskListCard.tsx` 里。活跃条目浮坞（`ActiveDock.tsx`）接进来
 * 之后需要显示同一件事（`assignee === 'job'`），而它不该从一个组件文件 import
 * 一张纯字符串表——那只是把耦合换个方向。这份文件本来就是**零依赖的措辞表**
 * （`toolLabelOf` / `processState` / `isDoneStatus` 都住这儿），一张
 * `assignee → 中文` 的表天然属于它。移出来之后 `TaskListCard.tsx` 与
 * `ActiveDock.tsx` 各自从这里 import，两处显示的词因此**保证是同一个字符串**，
 * 不会出现"卡片写后台作业、面板写后台"这种漂移。
 */
export const ASSIGNEE_LABELS: Readonly<Record<string, string>> = {
  job: '后台作业',
  'topos.external-agent': 'Agent 运行时',
  'topos.subagent': '子代理',
  'topos.team.member': '团队成员',
  // 改造之前落盘的那些项报的是裸值，见上。
  subagent: '子代理',
  member: '团队成员',
  user: '待处理',
};

/**
 * 一件事的 assignee 标签，一处判据、一处表。
 *
 * **不只是表要共用，"该不该标"这条判据本身也要共用。** 此前 `TaskListCard.tsx`
 * 与 `ActiveDock.tsx` 各写了一份"`undefined` / `self` 不标，其余都标"——两处代码
 * 长得几乎一样，直到有一天其中一处漏改（review 实测过一次：面板只对 `job` 标，
 * 卡片对所有非 `self` 标，`assignee: 'user'`——**正等着用户本人动手**的那一条——
 * 在面板上和普通清单项长得一模一样）。判据与表并成一个函数，两处消费者
 * （`TaskListCard.tsx`、`ActiveDock.tsx`）都从这里 import，谁也不再自己判一遍。
 *
 * 返回 `undefined` 就是"这一件不该标"；返回字符串就是**该显示的那句话**，
 * 认不出的分类原样透传（见 `ASSIGNEE_LABELS` 上方的说明）。
 */
export function assigneeLabelOf(assignee: string | undefined): string | undefined {
  if (assignee === undefined || assignee === 'self') {
    return undefined;
  }
  return labelIn(ASSIGNEE_LABELS, assignee) ?? assignee;
}

/**
 * 受阻卡在什么上。**四档要配齐**：`awaiting-quota` 是 `BLOCK_REASON_KINDS` 里的正式
 * 一档（`plugin-work` 的 `tools.ts` 还在提示词里教模型怎么写它），漏掉的后果是屏幕上
 * 出现字面量 `awaiting-quota`。
 *
 * **这张表从 `TaskListCard.tsx` 搬到这里，理由与 `ASSIGNEE_LABELS` 那次逐字相同**：
 * 第二个消费者出现了（团队活动面板的成员卡要说得出「它在等你」与「它在等配额」的
 * 区别）。抄第二份的结局这个仓库已经吃过一次——两处显示的词漂移，而两处都不报错。
 */
const BLOCKED_LABELS: Readonly<Record<string, string>> = {
  'awaiting-user': '待回复',
  'awaiting-approval': '等待审批',
  'awaiting-dependency': '等待依赖',
  'awaiting-quota': '等待资源配额',
};

/**
 * 认不出那一档时说的话。
 *
 * **不能退回 `kind` 本身**：协议明写这是个不透明分类（`protocol/work.ts`），运行时新增
 * 一档，原始键就直接上屏——正是 `rules/user-facing-copy.md` 禁令一。少说一句具体的，
 * 好过甩一个用户读不懂的英文枚举。
 */
const BLOCKED_FALLBACK = '等待中';

/**
 * 受阻成因 → 给人看的一档。缺席（不是 `blocked`）时回 `undefined`。
 *
 * **查表走 {@link labelIn}，不是 `BLOCKED_LABELS[kind]`**：`kind` 是不透明字符串、本端
 * 零校验，`kind: "toString"` 直接命中原型链上的函数而兜底不触发，屏幕上出现
 * `function toString() { [native code] }`。这一栏这一轮多了第二个消费者（团队活动面板的
 * 成员卡），把一个原本只在清单卡上的洞铺到了两处。
 */
export function blockedReasonLabelOf(kind: string | undefined): string | undefined {
  if (kind === undefined) {
    return undefined;
  }
  return labelIn(BLOCKED_LABELS, kind) ?? BLOCKED_FALLBACK;
}

const DONE_STATUSES: ReadonlySet<string> = new Set([
  'done',
  'completed',
  'failed',
  'rejected',
  'cancelled',
  'interrupted',
]);

export function isDoneStatus(status: string | undefined): boolean {
  return status !== undefined && DONE_STATUSES.has(status);
}

/**
 * 状态枚举 → 给人看的一档。
 *
 * **认不出的原样返回**，与工具名同一条规矩：协议里状态是可扩展的，将来长出新值时
 * 一个陌生的英文词比一个被吞掉的状态强得多。
 */
export function processState(status: string): string {
  /*
   * **工作项最常见的那个初始状态**，此前漏在这张表外面，于是屏幕上出现
   * 「已完成 / 失败 / pending」混排——三个词两种语言，而最该看懂的偏偏是英文那个。
   *
   * 「待办」而不是「等待中」：它是清单上还没轮到的那一项，不是在等谁。
   */
  if (status === 'pending') {
    return '待办';
  }
  if (status === 'in_progress' || status === 'running') {
    return '运行中';
  }
  if (status === 'done' || status === 'completed') {
    return '已完成';
  }
  if (status === 'blocked') {
    return '受阻';
  }
  if (status === 'failed') {
    return '失败';
  }
  if (status === 'rejected') {
    return '已拒绝 · 未执行';
  }
  if (status === 'interrupted') {
    return '已中断';
  }
  /*
   * 被叫停是成员那一侧真实存在的终态（`prompts/35-team.md`：做完 `done`、跑砸
   * `failed`、被叫停 `cancelled`）。少这一条不报错，屏幕上只是原样吐一个英文枚举
   * ——而那正好落在最需要说清楚的那一档上。
   */
  if (status === 'cancelled') {
    return '已取消';
  }
  return status;
}

/**
 * 这张卡默认展开还是收起。
 *
 * **运行中的展开、已完成的收起**：干完的东西不该继续占屏幕，而正在跑的要看得见。
 *
 * **带着收场原因的那一张是例外，一律展开。** 非正常收尾的原因是这张卡上唯一必须被
 * 读到的一句话（协议给 `subagent.status` 加这个字段的理由原话：不给原因，界面只能
 * 显示"失败了"，而"为什么"恰恰是用户唯一想知道的）。它同时又必然落在
 * `frozen === true` 那一侧——收场了才有原因——于是不单开这一条，它每次都被那条
 * "干完的收起"规则藏进折叠里，用户看到的仍旧是一张写着「失败」的空卡。
 *
 * 空串不算："上游明确无可奉告"没有任何东西可展开，为它默认展开只会摆出一个空框。
 */
export function defaultOpenOf(row: {
  readonly frozen: boolean;
  readonly status?: string | undefined;
  readonly reason?: string | undefined;
}): boolean {
  if (row.reason !== undefined && row.reason !== '') {
    return true;
  }
  return !(row.frozen || isDoneStatus(row.status));
}

/**
 * 长驻进程的状态 → 给人看的一档。
 *
 * **与 {@link processState} 分成两张表，不是图省事。** 那一张答的是工作项 / 子代理 /
 * 成员的状态（`pending` / `blocked` / `rejected` 这些），这一张答的是一个**操作系统进程**
 * 的收场，两个键空间只有 `running` / `failed` 两个字面量碰巧重合，而它们背后的东西不同
 * ——一条工作项 `failed` 是"这件活没干成"，一个进程 `failed` 是"它压根没起来或者撞了
 * 墙钟上限"。合成一张表就得在里面同时塞进「受阻」与「已收走」，而那张表哪一档属于谁，
 * 屏幕上没有任何一处说得出来。
 *
 * 四档的用词（裁决在 `topos-background-process-visibility` 的 design.md D8）：
 *
 *  - `running` → 与 `processState` 的同名档**逐字相同**（同一套视觉语言）；
 *  - `exited` → 「已结束」。退出码是**另一格**，不并进这个词：退出码 0 与 1 都是
 *    "它结束了"，把它们说成「已完成」与「失败」会让用户以为这是产品在替他判对错；
 *  - `killed` → 「已停止」。术语表把「收场」判给「已完成 / 已中断」，而被人按停这件事
 *    最准的说法就是「已停止」；
 *  - `failed` → 「执行出错」，术语表里逐字就是这三个字。
 *
 * **注册表给的那个值是屏幕上唯一的判据**：圆点的形状、这个词、色调三处读同一个值，
 * 分成几处各判一次的下场是其中一处漏档，而屏幕上不会有任何东西说得出为什么。
 */
export const BACKGROUND_STATUS_LABELS: Readonly<Record<string, string>> = {
  running: '运行中',
  exited: '已结束',
  killed: '已停止',
  failed: '执行出错',
};

/**
 * 查上面那张表。**认不出的原样返回**，与 {@link toolLabelOf} / {@link processState}
 * 同一条规矩：将来注册表长出新状态时，一个陌生的英文词比一个被吞掉的状态强得多。
 *
 * 走 `labelIn` 而不是 `table[key]`：这张表的键跟着线上那个字符串走，而那是**不可信
 * 输入**——`'toString'` 查出来是个函数，`?? 兜底` 不触发（函数不是 `undefined`），
 * 屏幕上于是出现 `function toString() { [native code] }`。这一条这张表与上面三张
 * 一视同仁。
 */
export function backgroundStatusLabelOf(status: string): string {
  return labelIn(BACKGROUND_STATUS_LABELS, status) ?? status;
}
