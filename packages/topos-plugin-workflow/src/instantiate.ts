/**
 * 流程模板 → 工作项子树。
 *
 * **纯函数模块**：吃一份已解析好的 `WorkflowTemplate`，吐一批 `WorkOperation`。
 * 它不认识存储、不认识事件总线、也不认识解析器——落盘是 `WorkStore.apply` 的事，
 * 不变量是 `work/tree.ts` 的事。这条分界买到三样东西：可测、可预演（把一批 create
 * 先摊给人看再决定要不要落）、以及"实例化失败就什么都没写进去"（整批被拒则整批不落地）。
 *
 * 几条本模块自己裁下来的规矩，理由写在这里，改之前先读：
 *
 *  1. **无条件合成一个模板根。** 模板的顶层步骤可能不止一个，而 spec 说的是"实例化出
 *     **一棵**子树"。若不合成根，一份有三个顶层步骤的模板就长成一片林子：调用方没有
 *     单一句柄可以取消/挂载/统计它，"这批项属于哪一次实例化"也只能靠 `origin.ref` 猜，
 *     而同一份模板实例化两次时那个 ref 是一样的。
 *     合成根**不看模板形状**（哪怕只有一个顶层步骤也照合），因为"结构随数据变形"的
 *     模块，调用方得先判一次模板长什么样才知道返回值什么形状。
 *
 *  2. **标记只落在自己那一步，不向下继承。** 标记是词法记号（spec 明写：词法匹配，
 *     不是自然语言理解），继承是一次推断。`[专家:x]` 的步骤若有子步骤，子步骤仍是
 *     `self`：那些子步骤是这次委派的**内部分解**，把它们逐个也标成子代理，等于一次
 *     委派起 N 个子代理，与作者写下"交给某专家做这件事"的意思正相反。
 *     （经 `parse.ts` 来的模板到不了这一格：带子步骤的 `[专家:x]` 在解析时就被拒。）
 *
 *  3. **标识由调用方注入。** 与 `WorkId`、运行标识同规矩：本模块不为生成标识而依赖
 *     `node:crypto`。注入的生成器给不出唯一值时**当场报错**——一棵标识相撞的子树
 *     落进树里只会得到一条 `duplicate-id`，而那时已经分不清是谁生成的了。
 *
 *  4. **一律落成 `pending`。** 实例化只是"把计划摊开"，不是"开始干"。落一个
 *     `in_progress` 会立刻和同层单一进行中的不变量打架，且"从哪一步开始"是随后的
 *     一个决定，不该由模板的书写顺序替人做主。
 */
import { subagentAssignee } from '@topos/plugin-subagent/assignee';
import type { WorkId, WorkItem, WorkOperation, WorkScope } from '@topos/plugin-work';

import type { WorkflowStep, WorkflowTemplate } from './types.js';
import { WorkflowError } from './types.js';

/*
 * 这里从前有一个 `WorkflowSubagentMode`（`[专家:x]` 起的子代理是一次性的还是可续的）
 * 与它对应的 `subagentMode` 入参。**两样都删了**：子代理那一侧的形态整个撤销，
 * 今天每一个子代理都是一次性的（见 `@topos/plugin-subagent` 的 `types.ts`）。
 */

export interface InstantiateWorkflowInput {
  /** 已解析好的模板。本模块不做解析，也不校验标记的拼写——那是 `parse.ts` 的职责。 */
  readonly template: WorkflowTemplate;
  /** 标识生成器。必须每次给出不同的值，否则当场报错（见文件头第 3 条）。 */
  readonly newId: () => WorkId;
  /** 从当前运行登记的成员执行者解析名称。 */
  readonly resolveMember?: ((name: string) => WorkItem['assignee'] | undefined) | undefined;
  /** 本次运行给所有成员步骤的材料定位与任务范围。 */
  readonly brief?: string | undefined;
  /**
   * 挂载点。给了就把模板根挂在它下面，不给就落在根层。
   *
   * **本模块不去猜"当前焦点"**：焦点住在会话里，是本模块看不见的状态；默默挂到焦点下
   * 会让同一次调用在不同时刻长出位置不同的树，而返回值里没有任何东西能说明它挂在了哪。
   */
  readonly parentId?: WorkId | undefined;
  /**
   * 整棵子树的作用域，默认 `session`。
   *
   * 默认会话级是保守选择：工作区级的项跨会话存活并会被自动注入，那是一次升格，
   * 该由调用方明说。挂载点比子树窄时（会话级父项 + 工作区级子树）本模块**不擅自纠正**，
   * 而是让 `work/tree.ts` 按 `scope-mismatch` 拒掉——它才是不变量的唯一判定处。
   */
  readonly scope?: WorkScope | undefined;
}

export interface WorkflowInstantiation {
  /** 合成出来的模板根。取消/挂载/统计这次实例化的**唯一句柄**。 */
  readonly rootId: WorkId;
  /** 与 `template.steps` **逐位对应**的工作项标识。 */
  readonly stepIds: readonly WorkId[];
  /**
   * 一批 `create`，**按树序**（父项必在子项之前）。
   *
   * 顺序是有语义的两件事：父项先落盘，否则真树报 `parent-missing`；同层顺序即模板顺序，
   * 「必经步骤阻塞后继」里的"后继"就是它。
   */
  readonly operations: readonly WorkOperation[];
}

function invalid(message: string): WorkflowError {
  return new WorkflowError('workflow-invalid', message);
}

function nonEmpty(value: string): boolean {
  return value.trim() !== '';
}

/** 逐步校验模板自身的形状。**先整体校验再产出**：半棵树比没有树更糟。 */
function checkStep(entry: WorkflowStep, at: number): void {
  if (!nonEmpty(entry.title)) {
    throw invalid(`流程步骤 #${at} 的标题为空`);
  }
  if (!Number.isInteger(entry.depth) || entry.depth < 0) {
    throw invalid(`流程步骤「${entry.title}」的层级 ${String(entry.depth)} 不是非负整数`);
  }
  // 空专家名会落成一个指向"没有名字的专家"的子代理，起不来且报不出是哪一步的错。
  if (entry.expert !== undefined && !nonEmpty(entry.expert)) {
    throw invalid(`流程步骤「${entry.title}」的专家名为空`);
  }
}

/**
 * 一步的执行者：只看它自己的 `[专家:x]`，不看祖先（文件头第 2 条）。
 *
 * 子代理信封的项推进到进行中时，由 `@topos/plugin-subagent` 贡献的工作项执行体接手
 * （`adopt.ts`）：起专家 x、结论回到账上、该步随专家收尾落终态。本模块只负责落信封。
 */
function resolveAssignment(
  entry: WorkflowStep,
  resolveMember: InstantiateWorkflowInput['resolveMember'],
): Pick<WorkItem, 'assignee' | 'requiresOutput'> {
  if (entry.member === undefined) {
    return {
      assignee: entry.expert === undefined ? { kind: 'self' } : subagentAssignee(entry.expert),
    };
  }
  if (entry.expert !== undefined) {
    throw invalid(`步骤「${entry.title}」不能同时指定成员和专家。`);
  }
  const assignee = resolveMember?.(entry.member);
  if (assignee === undefined) {
    throw invalid(
      `无法指派步骤「${entry.title}」。请选择包含成员「${entry.member}」的小队后重试。`,
    );
  }
  return { assignee, requiresOutput: true };
}

function linkPrerequisites(
  entry: WorkflowStep,
  id: WorkId,
  prior: Map<string, WorkId>,
): Pick<WorkItem, 'dependsOn'> {
  const dependsOn = (entry.prerequisites ?? []).map((key) => {
    const predecessor = prior.get(key);
    if (predecessor === undefined) {
      throw invalid(`步骤「${entry.title}」的前置 ${key} 必须是之前声明的成员步骤。`);
    }
    return predecessor;
  });
  if (entry.key !== undefined) {
    if (prior.has(entry.key)) {
      throw invalid(`步骤标识 ${entry.key} 重复。`);
    }
    prior.set(entry.key, id);
  }
  return dependsOn.length === 0 ? {} : { dependsOn };
}

function memberLinks(
  entry: WorkflowStep,
  id: WorkId,
  prior: Map<string, WorkId>,
): Pick<WorkItem, 'dependsOn'> {
  if (entry.member !== undefined) {
    return linkPrerequisites(entry, id, prior);
  }
  if (entry.key !== undefined || entry.prerequisites !== undefined) {
    throw invalid(`步骤「${entry.title}」的标识和前置需要配合 [成员] 使用。`);
  }
  return {};
}

function stepDetail(entry: WorkflowStep, brief: string | undefined): string | undefined {
  if (entry.member === undefined || brief === undefined || !nonEmpty(brief)) {
    return entry.body;
  }
  return [entry.body, `## 本次任务资料\n${brief}`].filter(Boolean).join('\n\n');
}

/**
 * 按 `depth` 把扁平步骤串成父子链。
 *
 * `chain[d]` 记的是**最近一个** depth 为 d 的步骤标识，于是 depth d 的父项就是
 * `chain[d - 1]`。取不到就是层级跳跃（0 → 2）：此时任何"补一个中间父项"的自作主张
 * 都会造出一个模板里根本没有的步骤，且从此没人知道它是补出来的。
 */
function parentOf(chain: readonly WorkId[], entry: WorkflowStep, rootId: WorkId): WorkId {
  if (entry.depth === 0) {
    return rootId;
  }
  const parent = chain[entry.depth - 1];
  if (parent === undefined) {
    throw invalid(`流程步骤「${entry.title}」的层级 ${entry.depth} 跳过了上一层，无处挂靠`);
  }
  return parent;
}

/**
 * 把一份模板实例化成一棵工作项子树。
 *
 * 只产出操作，不落盘：交给 `WorkStore.apply` 一次性落，任一条被拒则整批不落地。
 *
 * @throws {WorkflowError} `workflow-invalid`：模板自身不合法（无步骤、层级跳跃、空标题、空专家名）。
 * @throws {Error} 注入的 `newId` 给出了重复标识。
 */
export function instantiateWorkflow(input: InstantiateWorkflowInput): WorkflowInstantiation {
  const { template, newId } = input;
  const scope = input.scope ?? 'session';
  const ref = template.meta.name;

  if (template.steps.length === 0) {
    throw invalid(`流程「${ref}」没有任何步骤，实例化不出工作项`);
  }
  template.steps.forEach(checkStep);
  if (template.steps[0]?.depth !== 0) {
    throw invalid(`流程「${ref}」的首个步骤不在第 0 层，整棵子树无处扎根`);
  }

  const seen = new Set<WorkId>();
  const mint = (): WorkId => {
    const id = newId();
    if (!nonEmpty(id) || seen.has(id)) {
      throw new Error(`实例化流程「${ref}」时拿到了重复或空的工作项标识 ${JSON.stringify(id)}`);
    }
    seen.add(id);
    return id;
  };

  const base = { scope, status: 'pending', origin: { kind: 'workflow', ref } } as const;
  const rootId = mint();
  const root: WorkItem = {
    ...base,
    id: rootId,
    title: ref,
    assignee: { kind: 'self' },
    ...(input.parentId === undefined ? {} : { parentId: input.parentId }),
    ...(nonEmpty(template.meta.description) ? { detail: template.meta.description } : {}),
  };

  const operations: WorkOperation[] = [{ kind: 'create', item: root }];
  const stepIds: WorkId[] = [];
  // 最近一个各层步骤的标识。深层步骤结束后残留的旧值取不到——层级只会逐层加深，
  // 回到浅层时 `chain[depth]` 会被当层的新步骤覆盖。
  const chain: WorkId[] = [];
  const prior = new Map<string, WorkId>();

  for (const entry of template.steps) {
    const id = mint();
    stepIds.push(id);
    chain[entry.depth] = id;
    const detail = stepDetail(entry, input.brief);
    operations.push({
      kind: 'create',
      item: {
        ...base,
        id,
        parentId: parentOf(chain, entry, rootId),
        title: entry.title,
        ...resolveAssignment(entry, input.resolveMember),
        ...memberLinks(entry, id, prior),
        ...(detail === undefined ? {} : { detail }),
        // 三个约束字段**逐个照抄**，`undefined` 就不带这个键：契约里"键不存在"与
        // "键为 undefined"同义，而带一个 `required: undefined` 只会让落盘的记录变胖。
        ...(entry.required === undefined ? {} : { required: entry.required }),
        ...(entry.needsApproval === undefined ? {} : { needsApproval: entry.needsApproval }),
        ...(entry.parallelChildren === undefined
          ? {}
          : { parallelChildren: entry.parallelChildren }),
      },
    });
  }

  return { rootId, stepIds, operations };
}
