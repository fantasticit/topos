/**
 * 一行过程**是谁在干、是哪一类事**：中文名 + 色调 + 图标。
 *
 * 从 `process-names.ts` 分出来是因为两件事不一样：那份管的是"工具标识 → 给人看的
 * 名字"，这份管的是**辨识度**——一屏十几条过程全是同一种灰，用户得逐条读字才知道
 * 哪条是派出去的专家、哪条是在读文件。色调与图标是给眼睛的索引，名字是给脑子的。
 *
 * 三条纪律，与 `process-names.ts` 同源：
 *
 *  1. **认不出的原样显示**。硬造一个中文名比露出标识更糟——用户至少还能拿原名去搜。
 *  2. **色调只出 token 名**，不出色值。真正的颜色在 `tokens.css` 里按亮暗两套定义，
 *     这里只说"它属于哪一档"（见 rules/frontend-theming.md：颜色不进组件）。
 *  3. **同一件事同一个身份**。`work_create` / `work_update` / `work_query` 是同一份
 *     清单的三种动作，Windows 的 `PowerShell` 与 `Bash` 是同一件事——它们必须同色，
 *     否则色调就成了噪音而不是索引。
 */
import {
  PROCESS_KIND_LABELS,
  mcpToolLabelOf,
  toolLabelOf,
  messageToolNameOf,
} from './process-names.js';

/** 色调档位。**与 `tokens.css` 的 `--tone-*` 一一对应**，多一档少一档都要两边一起改。 */
export const AGENT_TONES = [
  'slate',
  'blue',
  'violet',
  'teal',
  'amber',
  'green',
  'rose',
  'cyan',
  'indigo',
] as const;

export type AgentTone = (typeof AGENT_TONES)[number];

/**
 * 图标键。**不是组件**——这份模块要能被纯函数用例直接跑，不该拖进 React。
 * 键到 Lucide 组件的映射在 `AgentIcon.tsx` 那一处。
 *
 * 写成**运行时数组**（与 `AGENT_TONES` 同一形态）而不是纯类型联合，是因为外来的
 * 呈现描述必须在运行时校验一个图标名认不认得——只有类型的话，那一步就得在别处
 * 另抄一份名单，而抄两份名单正是本仓库已经踩过的那个坑（工具名的三张表至今不同步）。
 * `AgentIcon.tsx` 的 `Record<AgentIconKey, LucideIcon>` 仍在编译期反向咬住这份名单：
 * 这里加一个键而那边没认领，当场编译不过。
 */
export const AGENT_ICON_KEYS = [
  'bot',
  'eraser',
  'telescope',
  'list-tree',
  'clipboard-check',
  'shield-check',
  'pen-line',
  'file-text',
  'file-pen',
  'square-pen',
  'terminal',
  'file-search',
  'search',
  'puzzle',
  'list-checks',
  'notebook-pen',
  'database',
  'users-round',
  'messages-square',
  'workflow',
  'message-question',
  'plug',
  'wrench',
  'brain',
  'bug',
  'hammer',
  'compass',
  'package-check',
  'package-open',
  'package-search',
  'paperclip',
  'image',
  'hourglass',
  'user-round-plus',
  'download',
  'circle-stop',
  // 外观那一族。**没有拿现成的凑**：`image` 已经归看图 / 画图，混用会让「换了个
  // 主题」在一屏过程里读成「又生成了一张图」。
  'palette',
  'paintbrush',
  'type',
] as const;

export type AgentIconKey = (typeof AGENT_ICON_KEYS)[number];

/**
 * 认不出的图标落到哪一枚、认不出的色调落到哪一档。**降级只此一处定义。**
 *
 * 谁在用：外来呈现描述的校验（`presentation.ts`）、以及 `AgentIcon` 自己的最后一道
 * 兜底。两处各写一个字面量的话，某天改了其中一个，另一处会静静地画出另一个东西——
 * 而这类漂移没有任何一处会报错（工具名那三张表就是这么散掉的）。
 *
 * 拼图是给**插件**的：它本来就是"外面装进来的一块"，比一个通用扳手说得更准。
 */
export const FALLBACK_ICON: AgentIconKey = 'puzzle';
export const FALLBACK_TONE: AgentTone = 'slate';

/** 一个外来的图标名认不认得。认不出落 `FALLBACK_ICON`，**不抛**。 */
export function iconKeyOf(value: unknown): AgentIconKey {
  return AGENT_ICON_KEYS.includes(value as AgentIconKey) ? (value as AgentIconKey) : FALLBACK_ICON;
}

/** 一个外来的色调认不认得。认不出落中性档——**不是**随手挑一个暖色。 */
export function toneOf(value: unknown): AgentTone {
  return AGENT_TONES.includes(value as AgentTone) ? (value as AgentTone) : FALLBACK_TONE;
}

export interface AgentIdentity {
  /** 给人看的名字。认不出时是原标识，**不是**编出来的中文名。 */
  readonly label: string;
  readonly tone: AgentTone;
  readonly icon: AgentIconKey;
}

/**
 * 预制专家的中文名**不是这里发明的**，而且从本轮起有了一个**说得出名字的真相源**：
 * `packages/topos-core/assets/experts/*.json` 的 **`profession` 字段**
 * （`topos-expert-market` 裁决①）。
 *
 * 此前这条注释指的是「描述第一句就是『调研员：……』」。那句话现在**降级成散文**：
 * 描述是模型面（D1），从一段模型面散文里正则出界面上的名字，是把两件写法要求相反的
 * 事又绑回一起。全仓没有一行代码从它里面切称呼，也不许有。
 *
 * **这张表因此是镜像，不是第二个真相源。** 它还留着是因为这个模块跑在 webview 里，
 * `subagent.started` 只发得出 `expert` 标识，它读不到那份 JSON；删掉它的代价是转录里
 * 显示 `chief-editor`。镜像与抄件的差别就是有没有那条跨包用例——
 * `test/agent-identity.test.ts` 逐字比对 `label` 与资产的 `profession`，漂了当场红。
 *
 * 因此这张表的**唯一合法扩充方式**是：预制资产里新增了一位专家，且它声明了
 * `profession`。用户自己写的专家走兜底——原样显示标识、按名字定色。
 */
const EXPERTS: Readonly<Record<string, AgentIdentity>> = {
  'chief-editor': { label: '研究主编', tone: 'violet', icon: 'list-tree' },
  researcher: { label: '课题研究员', tone: 'cyan', icon: 'telescope' },
  reviewer: { label: '草稿审稿人', tone: 'blue', icon: 'clipboard-check' },
  writer: { label: '报告撰写人', tone: 'amber', icon: 'pen-line' },
  'product-director': { label: '产品舵手', tone: 'green', icon: 'compass' },
  architect: { label: '架构师', tone: 'indigo', icon: 'brain' },
  engineer: { label: '开发工程师', tone: 'teal', icon: 'hammer' },
  'delivery-lead': { label: '交付总监', tone: 'rose', icon: 'package-check' },
};

/**
 * 认不出的名字落到哪一档。**中性色不在里面**——那一档留给"认不出的工具"，
 * 而一位用户自己写的专家不该看起来像一次无名调用。
 */
const NAMED_TONES: readonly AgentTone[] = ['blue', 'violet', 'teal', 'amber', 'green', 'cyan'];

/** 同名恒定、跨会话恒定：色调是用来认人的，每次刷新换一个色等于没有。 */
export function toneOfName(name: string): AgentTone {
  let hash = 0;
  for (const ch of name) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return NAMED_TONES[hash % NAMED_TONES.length] ?? 'slate';
}

export function expertIdentityOf(name: string): AgentIdentity {
  return EXPERTS[name] ?? { label: name, tone: toneOfName(name), icon: 'bot' };
}

/**
 * 一位**团队成员**的身份：名字是它自己的，图标跟着专家走。
 *
 * 与 `expertIdentityOf` 分开的理由就是这次要修的毛病：成员的显示名必须是**成员名**
 * （团里的哪个位置），否则两个同专家的成员在屏幕上长得一模一样；而"用的是谁的本事"
 * 由图标承担——同一份本事同一个符号，一屏扫过去认得出。
 *
 * 色调按**成员名**取（`toneOfName` 同名恒定）：跟着专家取色的话，同专家的两位又会
 * 撞成同一种颜色，色调就不再是认人的索引了。
 */
export function memberIdentityOf(member: string, expert: string): AgentIdentity {
  return { label: member, tone: toneOfName(member), icon: expertIdentityOf(expert).icon };
}

/** 这些工具是**同一件事**的不同动作，必须共用一个身份。 */
const TOOL_IDENTITY: Readonly<Record<string, Omit<AgentIdentity, 'label'>>> = {
  conversation_read: { tone: 'violet', icon: 'messages-square' },
  agent_list_participants: { tone: 'violet', icon: 'messages-square' },
  agent_post_message: { tone: 'violet', icon: 'messages-square' },
  agent_handoff: { tone: 'violet', icon: 'messages-square' },
  external_agent_list: { tone: 'violet', icon: 'bot' },
  external_agent_dispatch: { tone: 'violet', icon: 'bot' },
  external_agent_send: { tone: 'violet', icon: 'messages-square' },
  external_agent_inspect: { tone: 'violet', icon: 'telescope' },
  external_agent_wait: { tone: 'violet', icon: 'hourglass' },
  external_agent_cancel: { tone: 'violet', icon: 'circle-stop' },
  connector_send: { tone: 'blue', icon: 'messages-square' },
  Read: { tone: 'blue', icon: 'file-text' },
  Write: { tone: 'amber', icon: 'file-pen' },
  Edit: { tone: 'amber', icon: 'square-pen' },
  Bash: { tone: 'violet', icon: 'terminal' },
  PowerShell: { tone: 'violet', icon: 'terminal' },
  // 后台那两件与前台命令同族（同色调），但各自换一个图标：一个还在跑、一个收走它。
  BackgroundOutput: { tone: 'violet', icon: 'hourglass' },
  BackgroundKill: { tone: 'violet', icon: 'circle-stop' },
  Glob: { tone: 'cyan', icon: 'file-search' },
  Grep: { tone: 'cyan', icon: 'search' },
  Skill: { tone: 'rose', icon: 'puzzle' },
  /*
   * 与装载技能同一档色（都是技能那一摊），但**图标另给一个**：它是两件里唯一
   * 往盘上写东西的（落点还在工作区之外的 `<home>/skills`，因此要过审批闸）。
   * 同形同色会让"又装了一份新技能"混进"读了一次技能正文"的队列——与
   * `memory_remove` 单独给 `eraser` 是同一条理由。
   */
  skill_install: { tone: 'rose', icon: 'download' },
  work_create: { tone: 'green', icon: 'list-checks' },
  work_update: { tone: 'green', icon: 'list-checks' },
  work_query: { tone: 'green', icon: 'list-checks' },
  work_waive: { tone: 'green', icon: 'list-checks' },
  blackboard_read: { tone: 'teal', icon: 'notebook-pen' },
  blackboard_write: { tone: 'teal', icon: 'notebook-pen' },
  // 召集与组建与黑板同色：它们是同一件事的三个面（带上谁、写给谁看）。
  team_start: { tone: 'teal', icon: 'users-round' },
  team_create: { tone: 'teal', icon: 'user-round-plus' },
  /*
   * 建专家与组队同属"编排前的准备"那一档，因此同色；图标另给一个，因为它造出来的
   * 不是一个团而是**一份能力**——建完还得写进成员表才用得上（core 的 `expert_create`
   * 描述原话）。同形同色会让这两步在一屏过程里读成同一件事。
   */
  expert_create: { tone: 'teal', icon: 'bot' },
  memory_write: { tone: 'teal', icon: 'database' },
  memory_search: { tone: 'teal', icon: 'database' },
  memory_update: { tone: 'teal', icon: 'square-pen' },
  /*
   * 与另外三件同一档色（都是记忆那一摊），但**图标换成 `eraser`**：它是四件里唯一
   * 会让盘上少一行的，而且删掉的东西没有第二份。同形同色会让它在一屏过程里混进
   * 「又记了一条」的队列——那正是最不该看漏的一条。
   */
  memory_remove: { tone: 'teal', icon: 'eraser' },
  /*
   * 草稿与另外三件**刻意不同色**，跟的是 `Write` 那一档暖色：它做的事就是一次工作区
   * 写入，只是落点由运行时定，与"交付"无关。同色的话，一屏里「写下草稿」会混进交付
   * 那一队绿色，用户扫一眼数出来的"产出了几件"就是错的——而那正是他判断活干完了没有的
   * 依据。图标与 `Write` 再分开一枚：两者的标题栏摘要长得很像（都是一个名字）。
   */
  artifact_draft: { tone: 'amber', icon: 'pen-line' },
  artifact_publish: { tone: 'green', icon: 'package-check' },
  artifact_read: { tone: 'green', icon: 'package-open' },
  artifact_search: { tone: 'green', icon: 'package-search' },
  blob_read: { tone: 'blue', icon: 'paperclip' },
  image_describe: { tone: 'rose', icon: 'image' },
  // 画图与看图同形不同色：图标闭集里只有 `image` 一枚，为一个工具新增键要同时动
  // 闭集、`AgentIcon.tsx` 的 `Record` 与真实的 Lucide 组件三处，不成比例。
  // 色调担起区分：看图是读、画图是写，与 `memory_search`/`memory_write` 同一条路数。
  image_generate: { tone: 'violet', icon: 'image' },
  desktop_pet_install: { tone: 'violet', icon: 'package-check' },
  subagent_start: { tone: 'violet', icon: 'users-round' },
  subagent_wait: { tone: 'violet', icon: 'hourglass' },
  subagent_experts: { tone: 'violet', icon: 'telescope' },
  workflow_load: { tone: 'cyan', icon: 'workflow' },
  workflow_start: { tone: 'cyan', icon: 'workflow' },
  // 与 `theme_list` 同规矩：同族共色，列清单那一件用族里已有的图标即可——
  // 三件事在转录里靠中文名区分，不必为一次只读的枚举再占一枚图标。
  workflow_list: { tone: 'cyan', icon: 'workflow' },
  ask_user: { tone: 'amber', icon: 'message-question' },
  /*
   * 外观四件套。**整族独占 `indigo`**——九档色调里它此前一个工具都没占，而外观
   * 恰恰是唯一一族「改的是用户这台机器长什么样」的工具。跟别人共色的话，用户扫
   * 一屏过程时数不出「它到底动了几次我的界面」，而那正是他最想一眼看清的东西。
   *
   * 四枚图标各不相同，因为四件事的**不可逆程度**不一样：列是只读的，存只是多一份
   * 草稿，而换主题与改排版会让屏幕当场变样。同形的话，「看了一眼有哪些主题」会混进
   * 「把界面整个换掉」的队列——与 `memory_remove` 单独给 `eraser` 是同一条理由。
   */
  theme_list: { tone: 'indigo', icon: 'palette' },
  theme_save: { tone: 'indigo', icon: 'pen-line' },
  theme_apply: { tone: 'indigo', icon: 'paintbrush' },
  theme_typography: { tone: 'indigo', icon: 'type' },
  /*
   * 知识库四件套（`@topos/plugin-wiki`）。
   *
   * **这一族没能独占一档色**，如实写在这里：九档色调此前已经全部有主，而为一族工具
   * 扩闭集要同时动 `AGENT_TONES`、主题变量与样式三处。选 `blue` 是因为它在工具里
   * 占得最少（只有 `Read` 与 `blob_read`），而三者的共同点恰好说得通——都是"取一份
   * 已经存在的材料"。四组 `tone + icon` 的组合仍然各不相同，一屏过程里区分得开。
   *
   * 图标同样从闭集里取，不新增：新增一枚要同时动闭集、`AgentIcon.tsx` 的 `Record`
   * 与真实的 Lucide 组件三处，为四个工具不成比例（`image_generate` 那条已经立过
   * 这个先例）。四枚各不相同，因为四件事的**不可逆程度**不一样：看一眼是只读的，
   * 建目录树只发生一次，收录只增不改，而整理会**改写 `gen/` 里已有的页面**。
   */
  wiki_init: { tone: 'blue', icon: 'list-tree' },
  wiki_ingest: { tone: 'blue', icon: 'download' },
  wiki_organize: { tone: 'blue', icon: 'notebook-pen' },
  wiki_status: { tone: 'blue', icon: 'file-search' },
  /*
   * 定时任务四件套（`@topos/plugin-automation`）。
   *
   * **这一族同样没能独占一档色**（九档此前已全部有主，扩闭集要同时动 `AGENT_TONES`、
   * 主题变量与样式三处）。选 `rose` 是因为它在工具里占得最少（`Skill` / `skill_install` /
   * `image_describe` 三个），撞色的代价最小。
   *
   * 图标从闭集里取，不新增（与知识库那一族同一条理由），四枚各不相同，因为四件事的
   * **不可逆程度**不一样：看一眼是只读的；建一条会让这台机器在没有人在场时自己动起来；
   * 改一格可能把它从停用拨到启用；删掉之后那条任务与它的安排一起没了。
   *
   *  - `hourglass` 说的是"一件将来才会发生的事"，与
   *    `subagent_wait` / `BackgroundOutput` 同形不同色——三者的共同点恰好说得通：
   *    都是"现在还没有结果，等着"。
   *  - 改与删跟 `memory_update` / `memory_remove` 取同一对图标，也是同一条理由：
   *    删是四件里唯一会让盘上少一条的，同形同色会让它混进"又改了一格"的队列。
   */
  automation_create: { tone: 'rose', icon: 'hourglass' },
  automation_list: { tone: 'rose', icon: 'list-checks' },
  automation_update: { tone: 'rose', icon: 'square-pen' },
  automation_delete: { tone: 'rose', icon: 'eraser' },
};

export function toolIdentityOf(name: string | undefined): AgentIdentity {
  if (name === undefined) {
    return { label: '', tone: 'slate', icon: 'wrench' };
  }
  const known = TOOL_IDENTITY[messageToolNameOf(name)];
  const label = toolLabelOf(name);
  if (known !== undefined) {
    return { label, ...known };
  }
  return mcpToolLabelOf(name) === undefined
    ? { label, tone: 'slate', icon: 'wrench' }
    : { label, tone: 'indigo', icon: 'plug' };
}

/**
 * 一行过程的身份。**子代理跟着专家走**——它显示的是"派出去的那个人"，
 * 而不是"调用了 subagent_start 这个工具"。
 */
export function processIdentityOf(row: {
  readonly kind: string;
  readonly name?: string | undefined;
  readonly expert?: string | undefined;
}): AgentIdentity {
  if (row.kind === 'subagent') {
    return expertIdentityOf(row.name ?? '');
  }
  // 成员跟着**成员名**走（`name` 是成员名，`expert` 只决定图标）：跟着专家走的话，
  // 同专家的两位在屏幕上撞成同一种颜色，色调就不再是认人的索引。
  if (row.kind === 'member') {
    return memberIdentityOf(row.name ?? '', row.expert ?? '');
  }
  if (row.kind === 'think') {
    return { label: '思考', tone: 'amber', icon: 'brain' };
  }
  if (row.kind === 'workflow') {
    return { label: row.name ?? '', tone: 'cyan', icon: 'workflow' };
  }
  return toolIdentityOf(row.name);
}

/**
 * 挑第一个非空的。**认不出的原样显示**这条纪律的通用小工具。
 *
 * 导出是因为 `ProcessCard.tsx` 的详情区（`think` 那一档的正文回退）也要用同一条
 * 顺序，不是只有 `processTitle` 用得上——两处各写一份的话，其中一份迟早漂移。
 */
export function firstNonEmpty(...parts: Array<string | undefined>): string {
  for (const part of parts) {
    if (part !== undefined && part !== '') {
      return part;
    }
  }
  return '';
}

/**
 * 一行过程**该显示的标题**。与 `processIdentityOf` 是同一件事的两面——那边回答
 * "什么色调、什么图标"，这里回答"叫什么"，两者共用同一份回退顺序，因此放在同一个
 * 文件里：拆成两处，"专家名编不出来就退到类别词"这条判断迟早会在其中一处漂移。
 *
 * `ProcessCard.tsx`（转录里 `subagent` / `workflow` / `tool` / `think` 四类的渲染）
 * 与 `active-dock.ts`（活跃条目浮坞的纯派生）都从这里取——面板与卡片必须说同一个
 * 标题，用词不一样会让用户以为是两件事。
 */
export function processTitle(row: {
  readonly kind: string;
  readonly name?: string | undefined;
  readonly preview?: string | undefined;
}): string {
  if (row.kind === 'subagent') {
    /*
     * 内置专家显示中文名（「调研员」而不是 `researcher`）——那个称呼来自资产自己的
     * 描述，不是这里编的。用户自己写的专家原样显示标识，见上面 `EXPERTS` 的说明。
     */
    /*
     * **退路里没有行标识**。子代理标识按协议是不透明串（`protocol/subagent.ts` 明说
     * 不得从中解析出名称），摆上去用户读到的是「1391874d-6d2c-…」——一行里没有一个字
     * 是给他的。续传时可能只收到状态帧（那一帧不带名字也不带任务），最后退到类别词。
     *
     * **历史那条链上现在通常有名字**：协议次版本 24 给 `subagent.report` 开了 `expert`
     * 的格子，投影照搬（`core/session/replay.ts`），于是历史卡上写的是「课题研究员」
     * 而不是类别词。退到类别词仍是真实的一档——次版本 24 之前落盘的老日志、以及派子
     * 代理时压根没点专家的那些，`expert` 缺席。**那时一个字都不编**：编出来的名字会被
     * 用户读成事实，说类别至少是真的。
     *
     * **退路里也没有 `preview`**。它曾经排在类别词前面，理由是"续传时先看到报告，
     * 拿那句短结论当标题勉强说得过去"。历史回放把这条退路的真面目露了出来：日志里
     * 那条 `subagent.report` 的正文是**进模型上下文的全文**（含包裹说明，见
     * `session/types.ts`），而收到报告就写进 `preview`（`transcript-subagent.ts`）
     * ——于是历史里每张子代理卡的标题都会是一整段报告，卡头成了一堵墙。
     *
     * 更根本的一条：标题回答的是"叫什么"，而一份报告不是一个名字。历史那条链上它
     * 已经由折叠区（全文）摆过一次，再摆进标题只有坏处——**摘要行不在这个清单里了**：
     * 同一次裁决把它也撤掉了（`ProcessCard.tsx` 的 `processSummary` 对没有 `workTitle`
     * 的子代理行不摆摘要行，判据同那道让位闸）。少了那一半前提，结论不变。名字编不
     * 出来就说类别——那句话至少是真的。
     */
    return firstNonEmpty(processIdentityOf(row).label, PROCESS_KIND_LABELS.subagent);
  }
  /*
   * 成员的标题是**成员名**，不是任务、更不是行标识（那里面裹着不透明的工作项标识）。
   * 同上，编不出名字时退到类别词，不把标识摆给用户看。
   */
  if (row.kind === 'member') {
    return firstNonEmpty(row.name, PROCESS_KIND_LABELS.member);
  }
  if (row.kind === 'tool') {
    // 工具名换成给人看的名字。**认不出的原样显示**，见 process-names.ts。
    return row.name === undefined ? firstNonEmpty(row.preview) : processIdentityOf(row).label;
  }
  if (row.kind === 'think') {
    // 思考流的正文归内容区：整段思考塞进标题，折叠头就成了一堵墙。
    return '思考';
  }
  return firstNonEmpty(row.preview, row.name);
}

/**
 * 任务项按状态取色。**干完的不是绿色的胜利**——它该淡下去；这里的绿只用在那枚勾上，
 * 真正抢眼的是受阻与失败两档。
 */
export function taskToneOf(status: string | undefined): AgentTone {
  if (status === 'done' || status === 'completed') {
    return 'green';
  }
  if (status === 'in_progress' || status === 'running') {
    return 'blue';
  }
  if (status === 'blocked') {
    return 'amber';
  }
  if (status === 'failed') {
    return 'rose';
  }
  return 'slate';
}

/**
 * 提示按级别取色。`info` 走中性——它本来就不该抢眼，
 * 一屏黄块会让用户学会无视整类提示（`notice-fields.ts` 记着那次实测）。
 */
export function noticeToneOf(level: string | undefined): AgentTone {
  if (level === 'error') {
    return 'rose';
  }
  if (level === 'warn') {
    return 'amber';
  }
  return 'slate';
}

/**
 * 「谁在干」那枚标签的色调。
 *
 * `self` 不该走到这里（缺省不标签）。其余四类各占一档：后台作业、子代理、团队成员、
 * 待你处理——最后一类必须是暖色，它是**唯一一类等着人动手**的。
 */
export function assigneeToneOf(assignee: string | undefined): AgentTone {
  if (assignee === 'job') {
    return 'teal';
  }
  /*
   * **两套键，与 `ASSIGNEE_LABELS` 同一条理由**（那边写了长的）：运行时把这两支
   * 执行者改成了带命名空间的信封（D5），线上取的是派发键；而改造之前落盘的项
   * 重放出来仍是裸值。少了裸值那一半，老项的标签会掉回中性色。
   */
  if (assignee === 'topos.subagent' || assignee === 'subagent') {
    return 'violet';
  }
  if (assignee === 'topos.team.member' || assignee === 'member') {
    return 'cyan';
  }
  if (assignee === 'user') {
    return 'amber';
  }
  return 'slate';
}

/**
 * 请求卡按落点取色：等着人点的最要紧，答完的收进中性。
 *
 * **`pending` 单独给一位，不由 `status` 推。** 状态说不出来（`undefined`）有两种
 * 来路，而它们要的颜色相反：一种是这一问**刚到**、还没入队，那时它就是等着人点的；
 * 另一种是重开客户端之后**落点丢了**——当初批没批只活在上一个界面进程里——那一问
 * 早就结束了。把后者也画成 amber，用户会在一屏历史里看到一排喊他动手的卡片，
 * 而它们一个都点不动。
 */
export function requestToneOf(status: string | undefined, pending: boolean): AgentTone {
  if (pending && (status === undefined || status === 'pending')) {
    return 'amber';
  }
  if (status === undefined) {
    return 'slate';
  }
  if (status === 'answered') {
    return 'green';
  }
  if (status === 'rejected') {
    return 'rose';
  }
  return 'slate';
}
