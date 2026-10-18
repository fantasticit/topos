/**
 * 能力 → 提示词装配**变量**的唯一翻译处。**与 `prompt-flags.ts` 是同一套形状。**
 *
 * ## 为什么变量也需要一个闭集
 *
 * `renderTemplate` 对缺变量是**抛错**（那是对的——把 `{{x}}` 原样发给模型更糟）。
 * 于是变量与节的关系，和标志与节的关系完全同构：
 *
 *  - **节里写了 `{{x}}` 却没人给 `x`** → `MISSING_VAR` → 整份系统提示词装不出来。
 *    这条是响的，与 `UNKNOWN_FLAG` 同构，跑一遍就知道。
 *  - **块已经搬进插件，变量却留在这张表里** → 核心那份产出兜底值（成员组三样是空串）
 *    并且**压掉**插件递进来的真值 → 那一节照常渲染，只是内容被掏空。
 *
 * **第二条比标志那条更坏**：标志被压掉的结果是整节消失，变量被压掉的结果是
 * 「一段读起来正常、事实全空」的提示词——模型拿到了工具与闸门，却不知道自己要达成什么、
 * 能派给谁。
 *
 * 两道闸因此照抄标志那两道，一个字不另发明（`test/composition/prompt-var-parity.test.ts`）：
 * 静态那道钉「闭集 == core 自己 prompts/ 里插值到的那些」，运行那道在
 * `assembleAgentPrompt` 里对重名当场拒绝。
 *
 * ## 外置的能力块**不在这张表里**
 *
 * 它们把自己的变量经 `promptContext.vars` 递进来（`assembleAgentPrompt` 的
 * `extraVars`）。搬走时必须把自己那几行从 `PROMPT_VAR_NAMES` 里删掉——`promptVarsOf`
 * 的返回值是**对象字面量**、类型是闭集的 `Record`，因此删了名字而没删产出（或反过来）
 * 当场编译不过。这正是标志那边 `PromptFlags` 给的那个编译期穷举，一字不差地照搬。
 *
 * **外置能力块的变量都已经走了这条路**：协作角色那几样随它的插件外置，`expertCatalog`
 * 随派生执行的那个插件外置，可复用指令目录变量也随所有者外置（各自那一节是它唯一的插值处——
 * 闭集的判据是"core 自己 `prompts/` 里插值到的那些"，节走了变量就必须跟着走）。
 * 三处都用 `promptContext.vars` 递真值，闸二保证核心不会拿一个兜底值把它压掉。
 * 这几行从闭集里删掉的同时，编译器逼着把 `promptVarsOf` 里对应的产出一起删——
 * 那正是这个设计要的东西。**闭集因此只剩 `workspaceRoot` 与 `runtimeInventory`
 * 两个**——后者留在核心，是因为插值它的 `20-tools.md` 是核心的节，且它讲的正是
 * 工具纪律本身：不知道有没有 npm，就不该按"有 npm"去做事。
 */
import { AGENT_RUNTIMES_ENV, describeRuntimeInventory } from '../node/agent-env.js';

/**
 * core 自己的 `prompts/` 里插值到的全部变量名。**闭集**。
 *
 * 顺序无所谓（静态那道闸两侧都排序后比较），但**每一行都要有一个真的用它的节**：
 * 多一个 = 上面第二条那个不响的形态，少一个 = `MISSING_VAR`。
 */
export const PROMPT_VAR_NAMES = [
  'workspaceRoot',
  'runtimeInventory',
  'today',
  'deferredCapabilityIndex',
] as const;

export type PromptVarName = (typeof PROMPT_VAR_NAMES)[number];

/** 变量全部显式声明。缺键与「值为空串」不是一回事。 */
export type PromptVars = Record<PromptVarName, string>;

/*
 * **领域变量的兜底跟着所有者走了。**
 *
 * 外置变量归能力所有者，兜底也跟着去了所有者的变量投影——判据一字未改：
 * 兜底是"这个变量没人给时取什么值"，那是**翻译处**的职责，而翻译处随变量走。
 *
 * 剩下的 `workspaceRoot` **没有兜底，也不该有**：它是 design §2 说的"全局只此一份
 * 事实"，编一个假的工作区根发给模型，比装配失败糟得多。
 */

/**
 * 翻译入参。字段与装配点手上那几样同名同义，抽成窄接口是为了让本函数
 * 不必拖进整份运行配置（与 `PromptCapabilityConfig` 同一条理由）。
 */
export interface PromptVarSources {
  /** 工作区根。**全局只此一份事实**（design §2），因此没有兜底。 */
  readonly workspaceRoot: string;
  /**
   * `Bash` 子进程的环境表，**只为从中取出运行时清单**（`TOPOS_RUNTIMES`）。
   *
   * 取自同一份表而不是另探一遍，是这里唯一说得通的做法：清单说的是"受限进程真正
   * 会执行到哪个文件"，而那取决于那张表上的 `PATH`。另算一遍必然与实际不符，
   * 且不符的现象只是模型一路撞 `command not found`。
   *
   * **有兜底**（与 `workspaceRoot` 不同）：没给环境表的装配是合法的，那时如实说
   * "本次没拿到清单"，而不是编一份。
   */
  readonly env?: Readonly<Record<string, string>> | undefined;
  /**
   * 现在几点。**只用来算"今天是哪天"**。
   *
   * 存在的理由是模型**猜不出来**：它手上只有训练数据的截止时间，而那离现在可能
   * 已经很远。实测形态——用户让扩展能力查资料，它按记忆里的年份去搜，
   * 搜回来一堆两年前的东西，而整条链上没有一处报错。
   *
   * 走接缝而不是直接 `new Date()`：这一层是纯翻译，一旦自己去读挂钟，
   * 「同一份输入装出同一份提示词」就不再成立，用例也没法钉住某一天。
   */
  readonly now?: (() => Date) | undefined;
  /**
   * 延迟加载索引，一组一行（`composition/deferred-prompt.ts` 算出）。**有兜底**：空串——
   * 没有激活组时那一节的 `when` 为假，不渲染；给空串只为让闭集完整。
   */
  readonly deferredCapabilityIndex?: string | undefined;
}

/**
 * 把本次装配手上的东西翻译成模板变量。
 *
 * **此处是唯一判定**：任何第二份「配置怎么变成模板变量」都会与这里漂移。
 *
 * 返回的是**对象字面量**且类型钉死在闭集上——这不是形式主义，它是闭集的执行层：
 * 从 `PROMPT_VAR_NAMES` 删一个名字，下面这个字面量立刻多出一个"未知属性"；
 * 加一个名字而不给产出，立刻少一个必填属性。两个方向都编译不过。
 */
export function promptVarsOf(sources: PromptVarSources): PromptVars {
  return {
    workspaceRoot: sources.workspaceRoot,
    runtimeInventory: describeRuntimeInventory(sources.env?.[AGENT_RUNTIMES_ENV]),
    today: localDateOf((sources.now ?? (() => new Date()))()),
    deferredCapabilityIndex: sources.deferredCapabilityIndex ?? '',
  };
}

/**
 * `YYYY-MM-DD`，**按本机时区**。
 *
 * 不用 `toISOString().slice(0, 10)`：那给的是 UTC 那一天，东八区的深夜与西半球的
 * 清晨都会差出一整天——而"今天"这件事上差一天，正是这个变量要治的病本身。
 */
function localDateOf(at: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${String(at.getFullYear())}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
