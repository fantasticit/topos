/**
 * 流程：**工作项树的模板来源**，不是新机制。
 *
 * 这条决定了整个模块的形状——流程不"执行"，它只**实例化一棵工作项子树**；
 * 此后的推进与普通清单走同一条路，因而天然可恢复、可展示、可压缩、可被子代理接管。
 * 若流程另起一套执行器，端侧就要渲染两种东西，模型也要多一个心智模型。
 *
 * 两条纪律写在这里：
 *
 *  1. **标记是词法匹配，不是自然语言理解**（spec 明写）。正文里写「这一步是必经的」
 *     不产生任何约束；只有 `[必经]` 这个记号才算数。
 *  2. **未知标记不得被静默忽略**。把 `[必经]` 拼成 `[必须]` 的模板若被静默放过，
 *     那条硬约束就凭空消失，而没有任何地方会报错——这正是"确定性从代码移到树上"
 *     之后最容易被忽略的失败形态。
 */
import type { ExpertName } from '@topos/core';

/** 流程名。文件名即名字（`<ws>/workflows/<name>/WORKFLOW.md`）。 */
export type WorkflowName = string;

/**
 * 渐进加载的**元数据**：启动时只有它进上下文。
 *
 * 与技能同规矩。正文可能有几百行，几十个流程的正文全灌进去，上下文还没开始干活
 * 就没了——而模型真正需要先知道的只有"有哪些流程、各自什么时候用"。
 */
export interface WorkflowMeta {
  readonly name: WorkflowName;
  readonly description: string;
  /** 什么时候该用它。模型据这句话决定要不要请求正文。 */
  readonly whenToUse?: string | undefined;
}

/** 步骤标记。**闭集**：新增一种要同时改这里、解析器与强制点，漏一处就编译不过。 */
export const WORKFLOW_MARKERS = ['必经', '需审批', '并行', '专家', '成员', '标识', '前置'] as const;
export type WorkflowMarker = (typeof WORKFLOW_MARKERS)[number];

/**
 * 一个步骤。
 *
 * 层级由 `depth` 表达（markdown 的标题/列表层级），实例化时变成父子链。
 * **顺序即数组顺序**——「必经步骤阻塞后继」里的"后继"就是它，因此这个数组的顺序
 * 是有语义的，不许在任何一层被重排。
 */
export interface WorkflowStep {
  readonly title: string;
  /** 从 0 起。同一父项下的兄弟拥有相同的深度。 */
  readonly depth: number;
  readonly required?: boolean | undefined;
  readonly needsApproval?: boolean | undefined;
  /** 本步骤的**子层**是否可并行（`[并行]` 标在父步骤上）。 */
  readonly parallelChildren?: boolean | undefined;
  /** `[专家:x]`：这一步交给以该专家配置起的子代理。 */
  readonly expert?: ExpertName | undefined;
  /** 由当前运行的成员执行器解析，交付结构化结果。 */
  readonly member?: string | undefined;
  readonly key?: string | undefined;
  readonly prerequisites?: readonly string[] | undefined;
  /**
   * 标题下、下一个标题之前的正文（去掉首尾空白）。没有正文就不带这个键。
   *
   * 实例化时落进工作项的 `detail`：交给专家的步骤，专家只看得到它和标题。
   */
  readonly body?: string | undefined;
}

export interface WorkflowTemplate {
  readonly meta: WorkflowMeta;
  readonly steps: readonly WorkflowStep[];
}

export const WORKFLOW_ERROR_CODES = [
  'workflow-not-found',
  /** 正文不合法：没有任何步骤、标题层级跳跃、frontmatter 缺必填字段。 */
  'workflow-invalid',
  /**
   * 出现了不认识的标记。
   *
   * **必须报错而不是忽略**：一个拼错的 `[必经]` 若被静默放过，那条硬约束就凭空消失。
   * 这条与「未知专家名」同规矩——报错里要列出认识哪几个，让人一眼看出自己拼错在哪。
   */
  'workflow-unknown-marker',
] as const;
export type WorkflowErrorCode = (typeof WORKFLOW_ERROR_CODES)[number];

export class WorkflowError extends Error {
  readonly code: WorkflowErrorCode;
  /** 认识的标记 / 已登记的流程名，视 code 而定。 */
  readonly known: readonly string[];

  constructor(
    code: WorkflowErrorCode,
    message: string,
    options?: { known?: readonly string[]; cause?: unknown },
  ) {
    super(message, options === undefined ? undefined : { cause: options.cause });
    this.name = 'WorkflowError';
    this.code = code;
    this.known = options?.known ?? [];
  }
}

/**
 * 流程正文的来源。**只读**，与专家同规矩：流程由用户与插件提供，运行时不写它。
 */
export interface WorkflowSource {
  /** 已登记流程的元数据。启动时进上下文的就是它。 */
  list(): Promise<readonly WorkflowMeta[]>;
  /** 取正文；没有这个名字时返回 `null`。 */
  load(name: WorkflowName): Promise<string | null>;
}
