/**
 * 流程模板的解析：一份 `WORKFLOW.md` → `WorkflowMeta` / `WorkflowTemplate`。
 *
 * 与 `src/expert/parse.ts` 同一条规矩：**读不出来就抛，不填缺省、不兜底**。这里的
 * 兜底比专家那边更隐蔽——流程的全部价值是「确定性从写死的代码移到树上的约束」，
 * 因此一条约束凭空消失且无人发现，是最贵的失败形态。三条纪律：
 *
 *  1. **标记是词法匹配。** 正文里写「这一步是必经的」不产生任何约束（spec 的 MUST NOT）。
 *     一旦解析器开始"读懂"句子，同一份模板在两次运行里可能给出不同的约束，
 *     而"这条约束是怎么来的"就再也答不上来了。
 *  2. **未知标记必须报错。** 把 `[必经]` 拼成 `[必须]` 的模板若被静默放过，
 *     「未完成时后继不得开始」这条硬约束就消失得毫无征兆。
 *  3. **元数据与正文分两个函数。** 启动时只调 `parseWorkflowMeta`，正文一个字都不进
 *     上下文；几十个流程的正文全灌进去，上下文还没开始干活就没了。
 *
 * 两处形状上的裁决（spec 与 design 都没写死，在此说明取舍）：
 *
 *  - **层级只从 ATX 标题层级来**，不看列表缩进。tasks 2.1 明写"层级与模板的标题层级
 *    对应"；而列表缩进在 markdown 里既可 2 空格也可 4 空格、还可混 tab，把它当层级
 *    等于让一次格式化改变工作项树的形状。
 *  - **标记只在标题行上认。** 标记依附于步骤，而步骤就是标题；正文里飘着的一个方括号
 *    没有可依附的步骤。反过来这也让正文里的 markdown 链接与反例不至于炸掉整份模板。
 */
import {
  WORKFLOW_MARKERS,
  WorkflowError,
  type WorkflowMarker,
  type WorkflowMeta,
  type WorkflowName,
  type WorkflowStep,
  type WorkflowTemplate,
} from './types.js';

/** frontmatter 与字段的词法，与 `src/prompt/section.ts` 保持同一形状（都是 md 前置块）。 */
const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const FIELD = /^([A-Za-z][A-Za-z0-9_-]*)[ \t]*:[ \t]*(.*)$/;
/** ATX 标题。要求 `#` 后有空白，否则 `#hashtag` 这种写法会凭空变成一个工作项。 */
const HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
/** 围栏代码块的开闭。围栏内的 `#` 是示例，不是步骤。 */
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*(\S*)/;
/** 标题行上的方括号组。**不认识就报错**，因此这里刻意不做任何豁免。 */
const BRACKET = /\[([^\][\n]*)\]/g;
/**
 * `[专家:x]` 里 x 的字符集，与 `src/expert/parse.ts` 的分节 id 同一套。
 *
 * 刻意在这里再写一遍而不是从专家层导入：这条校验的目的不是"和那边保持一致"，
 * 而是**不让流程模板里出现路径形状的东西**——x 会被拿去拼 `<ws>/experts/<x>.json`，
 * 而流程模板是用户与插件都能提供的数据。
 */
const EXPERT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** 半角与全角冒号都认：中文输入法下的冒号是打字法差别，不是语义差别。 */
const MARKER_ARGUMENT = /[:：]/;

/** frontmatter 认识的键。**未知键报错**，理由见 `parseFields`。 */
const META_KEYS = ['name', 'description', 'whenToUse'] as const;

function invalid(message: string, cause?: unknown): WorkflowError {
  return new WorkflowError(
    'workflow-invalid',
    message,
    cause === undefined ? undefined : { cause },
  );
}

function unquote(value: string): string {
  const trimmed = value.trim();
  const quoted =
    trimmed.length >= 2 &&
    (trimmed.startsWith('"') || trimmed.startsWith("'")) &&
    trimmed.endsWith(trimmed[0] as string);
  return quoted ? trimmed.slice(1, -1) : trimmed;
}

/**
 * frontmatter 的键值对。
 *
 * **未知键报错**，这一条与 `src/prompt/section.ts` 刻意相反。那边忽略未知键是为了
 * 前向兼容插件贡献的提示词文件；而 `WORKFLOW.md` 是用户对着当前运行时写的模板，
 * 把 `whenToUse` 拼成 `whenToUsee` 若被忽略，现象是"这个流程模型永远选不中"——
 * 与"我还没写这个流程"完全无法区分。报错里带上认识的键，拼错的人一眼能自救。
 */
function parseFields(block: string, name: WorkflowName): Map<string, string> {
  const fields = new Map<string, string>();
  for (const line of block.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }
    const matched = FIELD.exec(trimmed);
    if (matched === null) {
      throw invalid(`流程 ${name} 的 frontmatter 解析不了这一行：${trimmed}；只支持 键: 值 形式。`);
    }
    const key = matched[1] as string;
    if (!(META_KEYS as readonly string[]).includes(key)) {
      throw invalid(
        `流程 ${name} 的 frontmatter 出现未知键 ${key}；认识的键：${META_KEYS.join(' / ')}。`,
      );
    }
    if (fields.has(key)) {
      throw invalid(`流程 ${name} 的 frontmatter 重复声明了 ${key}。`);
    }
    fields.set(key, unquote(matched[2] as string));
  }
  return fields;
}

/** 非空字段。**空串不等于缺席**：写了一个空的 description 是手滑，不是"不想写"。 */
function nonEmpty(fields: Map<string, string>, key: string, name: WorkflowName): string {
  const value = fields.get(key);
  if (value === undefined || value.trim() === '') {
    throw invalid(`流程 ${name} 的 frontmatter 缺少非空的 ${key}。`);
  }
  return value.trim();
}

/**
 * 只解析元数据。**启动时进上下文的就是它的返回值**，因此本函数的返回值里
 * 不得出现任何来自正文的字符——`test/workflow/parse.test.ts` 对此有专门用例。
 */
export function parseWorkflowMeta(text: string, name: WorkflowName): WorkflowMeta {
  const matched = FRONTMATTER.exec(text);
  if (matched === null) {
    // 不拿第一行标题当描述凑合：那样"描述"会随作者改标题而变，而它是模型选流程的唯一依据。
    throw invalid(`流程 ${name} 没有 frontmatter；名称与描述必须显式声明，不从正文猜。`);
  }
  const fields = parseFields(matched[1] as string, name);

  const declared = fields.get('name');
  if (declared !== undefined && declared !== name) {
    // 与专家配置同规矩：静默以文件名为准，会让一份复制粘贴后忘了改名的模板悄悄顶替另一个流程。
    throw invalid(`流程模板自称 ${declared}，但它登记的名字是 ${name}；两者必须一致。`);
  }

  const description = nonEmpty(fields, 'description', name);
  const whenToUse = fields.has('whenToUse') ? nonEmpty(fields, 'whenToUse', name) : undefined;

  return Object.freeze({
    name,
    description,
    ...(whenToUse === undefined ? {} : { whenToUse }),
  });
}

/** 解析中的步骤：标记逐个往上盖，最后冻成 `WorkflowStep`。 */
interface StepDraft {
  required?: true;
  needsApproval?: true;
  parallelChildren?: true;
  expert?: string;
  member?: string;
  key?: string;
  prerequisites?: readonly string[];
}

/**
 * 标记表。**用 `Record<WorkflowMarker, …>` 而不是 switch**：`WORKFLOW_MARKERS`
 * 是闭集，往里加一种标记时这张表少一项就编译不过——漏掉解析器是最容易发生的那一处。
 */
const MARKER_APPLIERS: Readonly<
  Record<WorkflowMarker, (draft: StepDraft, argument: string | undefined, where: string) => void>
> = Object.freeze({
  必经: (draft, argument, where) => {
    rejectArgument('必经', argument, where);
    draft.required = true;
  },
  需审批: (draft, argument, where) => {
    rejectArgument('需审批', argument, where);
    draft.needsApproval = true;
  },
  并行: (draft, argument, where) => {
    rejectArgument('并行', argument, where);
    draft.parallelChildren = true;
  },
  专家: (draft, argument, where) => {
    if (argument === undefined || !EXPERT_NAME.test(argument)) {
      throw invalid(
        `${where} 的 [专家:x] 里 x 非法：${JSON.stringify(argument ?? null)}；` +
          `只允许字母数字与 . _ -，不得是路径。`,
      );
    }
    // **不校验这个专家是否存在**：解析层没有专家名册，拿不到也不该拿。
    // 存在性是实例化时的事，在那里报错才能给出"可选的专家有哪些"。
    draft.expert = argument;
  },
  成员: (draft, argument, where) => {
    if (!argument) {
      throw invalid(`${where} 的 [成员] 需要填写当前团队成员的名字。`);
    }
    draft.member = argument;
  },
  标识: (draft, argument, where) => {
    draft.key = stepKey(argument, where);
  },
  前置: (draft, argument, where) => {
    if (!argument) {
      throw invalid(`${where} 的 [前置] 需要填写成员步骤的标识。`);
    }
    const keys = argument.split(/[,，]/u).map((key) => stepKey(key.trim(), where));
    if (new Set(keys).size !== keys.length) {
      throw invalid(`${where} 的 [前置] 有重复标识。`);
    }
    draft.prerequisites = Object.freeze(keys);
  },
});

function stepKey(value: string | undefined, where: string): string {
  if (value === undefined || !EXPERT_NAME.test(value)) {
    throw invalid(`${where} 的步骤标识只允许字母数字与 . _ -。`);
  }
  return value;
}

function rejectArgument(marker: string, argument: string | undefined, where: string): void {
  if (argument !== undefined) {
    throw invalid(`${where} 的 [${marker}] 不接受参数，收到：${JSON.stringify(argument)}。`);
  }
}

function splitMarker(content: string): { keyword: string; argument: string | undefined } {
  const colon = content.search(MARKER_ARGUMENT);
  if (colon < 0) {
    return { keyword: content.trim(), argument: undefined };
  }
  return { keyword: content.slice(0, colon).trim(), argument: content.slice(colon + 1).trim() };
}

/**
 * 从标题行摘出标记，返回去掉标记后的标题。
 *
 * 三条不许放松的性质：任何方括号都必须是认识的标记；同一标记不许出现两次
 * （静默去重会盖住 `[专家:a] [专家:b]` 这种真冲突）；未知标记的报错要带上认识的清单。
 */
function takeMarkers(raw: string, where: string): { title: string; draft: StepDraft } {
  const draft: StepDraft = {};
  const seen = new Set<string>();

  for (const matched of raw.matchAll(BRACKET)) {
    const { keyword, argument } = splitMarker(matched[1] as string);
    const apply = Object.hasOwn(MARKER_APPLIERS, keyword)
      ? MARKER_APPLIERS[keyword as WorkflowMarker]
      : undefined;
    if (apply === undefined) {
      throw new WorkflowError(
        'workflow-unknown-marker',
        `${where} 出现不认识的标记 ${matched[0]}；认识的是：${WORKFLOW_MARKERS.map(
          (marker) => `[${marker}]`,
        ).join(' / ')}。`,
        { known: WORKFLOW_MARKERS },
      );
    }
    if (seen.has(keyword)) {
      throw invalid(`${where} 重复出现标记 [${keyword}]。`);
    }
    seen.add(keyword);
    apply(draft, argument, where);
  }

  return { title: raw.replace(BRACKET, ' ').replace(/\s+/g, ' ').trim(), draft };
}

/** 围栏状态机。围栏内的行一律原样跳过，连未知标记都不检查——那是示例，不是模板。 */
interface FenceState {
  marker: string | undefined;
}

function tracksFence(line: string, state: FenceState): boolean {
  const matched = FENCE.exec(line);
  if (matched === null) {
    return state.marker !== undefined;
  }
  const fence = matched[1] as string;
  if (state.marker === undefined) {
    state.marker = fence;
    return true;
  }
  const closes =
    fence[0] === state.marker[0] &&
    fence.length >= state.marker.length &&
    (matched[2] ?? '') === '';
  if (closes) {
    state.marker = undefined;
  }
  return true;
}

/**
 * 正文 → 步骤表。
 *
 * **层级基线取第一个标题**，其后不许比基线更浅（否则 depth 会是负数），也不许一次
 * 跳超过一层（`#` 直接到 `###` 时中间那层是谁？擅自补一层等于凭空造出一个工作项）。
 * **数组顺序即书写顺序**，任何一层都不重排——「必经步骤阻塞后继」里的"后继"就是它。
 */
function parseSteps(body: string, name: WorkflowName): readonly WorkflowStep[] {
  const steps: WorkflowStep[] = [];
  const fence: FenceState = { marker: undefined };
  let baseline: number | undefined;
  let previousDepth = -1;

  const bodies: string[][] = [];
  for (const line of body.split(/\r?\n/)) {
    const matched = tracksFence(line, fence) ? null : HEADING.exec(line);
    if (matched === null) {
      // 第一个标题之前的文字是整份流程的说明，不属于任何一步。
      bodies[steps.length - 1]?.push(line);
      continue;
    }
    const level = (matched[1] as string).length;
    const where = `流程 ${name} 的步骤「${line.trim()}」`;
    baseline ??= level;
    if (level < baseline) {
      throw invalid(`${where} 的标题层级比第一个标题还浅；层级基线由第一个标题定下。`);
    }
    const depth = level - baseline;
    if (depth > previousDepth + 1) {
      throw invalid(`${where} 的标题层级跳跃（从 ${previousDepth} 直接到 ${depth}）。`);
    }

    const { title, draft } = takeMarkers(matched[2] as string, where);
    if (title === '') {
      throw invalid(`${where} 去掉标记后没有标题文字。`);
    }
    steps.push(Object.freeze({ title, depth, ...draft }));
    bodies.push([]);
    previousDepth = depth;
  }

  if (steps.length === 0) {
    // 空模板不是"什么都不做的流程"，是一份写坏了的文件。
    throw invalid(`流程 ${name} 里一个步骤都没有；步骤由 markdown 标题定义。`);
  }
  rejectDelegatedParents(steps, name);
  return Object.freeze(steps.map((step, at) => withBody(step, bodies[at] ?? [])));
}

/** 把一步的正文挂上去；全是空白就不带这个键（与 `instantiate.ts` 不写空 `detail` 同规矩）。 */
function withBody(step: WorkflowStep, lines: readonly string[]): WorkflowStep {
  const text = lines.join('\n').trim();
  return text === '' ? step : Object.freeze({ ...step, body: text });
}

/**
 * **`[专家:x]` 的步骤不能有子步骤。**
 *
 * 专家交回的是一份结论，不是一棵子树：子步骤的执行者是主会话自己，专家看不到也收不了
 * 它们，而父项有未结束的子项时不许落 `done`——专家收尾那一刻会被拒，该步永远停在
 * 进行中。在解析这一层拒，`workflow_start`、清单与命令行读到的是同一句话。
 */
function rejectDelegatedParents(steps: readonly WorkflowStep[], name: WorkflowName): void {
  steps.forEach((step, at) => {
    const next = steps[at + 1];
    if (step.member !== undefined && step.expert !== undefined) {
      throw invalid(`流程 ${name} 的步骤「${step.title}」不能同时指定成员和专家。`);
    }
    if (step.member !== undefined && next !== undefined && next.depth > step.depth) {
      throw invalid(`流程 ${name} 的成员步骤「${step.title}」不能包含子步骤。`);
    }
    if (step.expert !== undefined && next !== undefined && next.depth > step.depth) {
      throw invalid(
        `流程 ${name} 的步骤「${step.title}」标了 [专家:${step.expert}]，不能再有子步骤——` +
          '专家只交回一份结论，收不了子步骤；把子步骤上移成同级步骤，或去掉 [专家] 标记。',
      );
    }
  });
}

/** 解析整份模板。**模型显式请求正文之后才该调它**。 */
export function parseWorkflowTemplate(text: string, name: WorkflowName): WorkflowTemplate {
  const meta = parseWorkflowMeta(text, name);
  const matched = FRONTMATTER.exec(text) as RegExpExecArray;
  return Object.freeze({ meta, steps: parseSteps(text.slice(matched[0].length), name) });
}
