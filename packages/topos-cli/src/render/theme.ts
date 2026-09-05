/**
 * 呈现符号与配色的**唯一来源**。
 *
 * 集中一处不是排版洁癖：符号和颜色是终端里唯一的"状态编码"，散落在各组件里
 * 就必然漂移——同一个"失败"在工具行是红叉、在收尾行是黄字，人读起来就得
 * 每次重新建立对应关系。
 *
 * 两条取舍：
 *
 *  1. **只用 ANSI 具名色，不写具体色值。** 终端主题千差万别，写死 RGB 会在浅色
 *     终端上变成看不见的字。具名色由终端自己映射到调色板，这是唯一能在两种底色
 *     下都保持可读的做法。
 *  2. **符号有一套纯 ASCII 的替身。** 旧版 Windows 控制台宿主（conhost）对宽字符
 *     的列宽计算与重绘有已知问题，符号会串位。这里不假装跨平台一致，而是给出
 *     一个可选的降级集合（见 `resolveGlyphs`），并在 README 里如实写明。
 */
import type {
  BoundaryKind,
  NoteLevel,
  PromptOutcome,
  RunOutcome,
  ToolCategory,
  ToolOutcome,
} from './types.js';

export type AnsiColor = 'green' | 'red' | 'yellow' | 'cyan' | 'magenta' | 'blue' | 'gray' | 'white';

export interface Badge {
  readonly symbol: string;
  readonly ascii: string;
  readonly color: AnsiColor;
  readonly label: string;
}

/** 工具结局。四态各有各的含义，**不许合并成"成功/失败"两态**。 */
export const TOOL_BADGES: Readonly<Record<ToolOutcome, Badge>> = {
  ok: { symbol: '◇', ascii: 'o', color: 'green', label: '完成' },
  error: { symbol: '✗', ascii: 'x', color: 'red', label: '出错' },
  // 被审批否决 ≠ 执行失败：前者是人的决定，后者是工具的结果。
  rejected: { symbol: '⊘', ascii: '!', color: 'yellow', label: '被拒绝' },
  cancelled: { symbol: '⊗', ascii: '-', color: 'gray', label: '被取消' },
};

/** 在飞的工具。 */
export const RUNNING_BADGE: Badge = {
  symbol: '●',
  ascii: '*',
  color: 'cyan',
  label: '运行中',
};

/**
 * 一件产出。
 *
 * 用**独立的符号与颜色**，而不是复用工具行的完成标记：产出是这次运行留下的东西，
 * 工具行是过程——两者在屏幕上滚过时必须一眼分得开，否则一屏几十行里
 * 唯一值得带走的那几行会被淹掉。
 *
 * 不用 emoji：宽字符在旧版 Windows 控制台里会串位，而本文件的整套符号
 * 都留着一份纯 ASCII 替身（见文件头第 2 条）。
 */
export const ARTIFACT_BADGE: Badge = {
  symbol: '◫',
  ascii: '+',
  color: 'cyan',
  label: '已产出',
};

export const NOTE_BADGES: Readonly<Record<NoteLevel, Badge>> = {
  info: { symbol: 'ℹ', ascii: 'i', color: 'blue', label: '提示' },
  warn: { symbol: '⚠', ascii: '!', color: 'yellow', label: '警告' },
  error: { symbol: '✖', ascii: 'X', color: 'red', label: '错误' },
};

/**
 * 运行结局。
 *
 * `max-turns` 与 `truncated` 用**警告色**而不是成功色，且措辞明说没做完——
 * 它们是伪成功，看起来像正常收尾恰恰是它们最危险的地方。
 */
export const RUN_BADGES: Readonly<Record<RunOutcome, Badge>> = {
  ok: { symbol: '✓', ascii: 'v', color: 'green', label: '运行结束' },
  error: { symbol: '✖', ascii: 'X', color: 'red', label: '运行出错' },
  interrupted: { symbol: '⊗', ascii: '-', color: 'gray', label: '已中止' },
  'max-turns': { symbol: '⚠', ascii: '!', color: 'yellow', label: '达到最大轮数（任务未必完成）' },
  truncated: { symbol: '⚠', ascii: '!', color: 'yellow', label: '输出被截断（答案可能只有半截）' },
  // 两条路都落到这里：对端协议较新（结局值本端不认识），或端点回了一个本端不认识
  // 的终止原因（协议的 `unknown_stop`）。措辞因此说的是**后果**而不是成因——
  // 两者对用户是同一件事：这次到底做完没有，我们不知道，别当成完成了。
  unknown: { symbol: '?', ascii: '?', color: 'magenta', label: '未知结局（是否完成不确定）' },
};

/**
 * 应答结局。
 *
 * **`unavailable` 与 `rejected` 的符号、颜色、措辞三者都不同**，这是四态设计在
 * 呈现层的验收点：非交互模式下用户看到的必须是"没人可问"，而不是"被否决了"——
 * 后者会让人以为自己（或某条策略）拒绝了它，从而去改一个根本不存在的决定。
 */
export const PROMPT_BADGES: Readonly<Record<PromptOutcome, Badge>> = {
  allowed: { symbol: '✓', ascii: 'v', color: 'green', label: '本次允许' },
  rejected: { symbol: '⊘', ascii: '!', color: 'yellow', label: '已拒绝' },
  cancelled: { symbol: '⊗', ascii: '-', color: 'gray', label: '已取消' },
  answered: { symbol: '✓', ascii: 'v', color: 'green', label: '已答复' },
  unavailable: { symbol: '⊟', ascii: '#', color: 'magenta', label: '无应答通道（未询问）' },
};

/** 待处置的审批 / 提问。用醒目色：它是唯一一种**要用户动手**的活跃内容。 */
export const PROMPT_BADGE: Badge = {
  symbol: '⚠',
  ascii: '!',
  color: 'yellow',
  label: '需要确认',
};

/**
 * 边界类别的措辞。
 *
 * 措辞在这里而不在翻译层：翻译层交出的是**结构化的值**（路径、主机、数量），
 * 怎么念给人听是呈现的事。两者分开，换一种语言不必碰协议消费路径。
 */
export const BOUNDARY_LABELS: Readonly<Record<BoundaryKind, string>> = {
  'command-exact': '执行精确命令',
  'path-changed': '目标真实路径已改变',
  'tool-side-effect': '执行有副作用的工具',
  'tool-unknown-side-effect': '工具未声明安全范围',
  'path-outside': '写入工作区之外',
  'network-egress': '出网',
  'delete-bulk': '批量删除',
  'host-tool': '调用宿主工具',
  quota: '触及预算上限',
  other: '未知边界（对端协议较新）',
};

/** 判定来源的措辞。`kernel` = 系统事实上拦下了，问用户放行也没用。 */
export const ENFORCED_BY_LABELS: Readonly<Record<'policy' | 'kernel', string>> = {
  policy: '策略判定',
  kernel: '内核强制',
};

/** 工具进度行的引导符。缩进一级，明示它从属于上面那一行。 */
export const PROGRESS_GLYPH = { glyph: '›', ascii: '>' } as const;

/** 工具类别的前缀符号。认不出的类别落到 `other`，而不是不显示。 */
export const CATEGORY_SYMBOLS: Readonly<Record<ToolCategory, { glyph: string; ascii: string }>> = {
  read: { glyph: '▤', ascii: 'R' },
  write: { glyph: '✎', ascii: 'W' },
  exec: { glyph: '⌘', ascii: '$' },
  search: { glyph: '⌕', ascii: '?' },
  skill: { glyph: '✦', ascii: 'S' },
  ask: { glyph: '☰', ascii: 'A' },
  other: { glyph: '·', ascii: '.' },
};

/**
 * 持续会话的界面符号。
 *
 * `working` 是**运行中**的指示：一次运行全程静默时，人无法区分"在跑"与"卡死"，
 * 而这个区别决定了他会等下去还是按下中断。
 */
export const INPUT_GLYPHS = {
  prompt: { glyph: '→', ascii: '>' },
  /** 块光标：浅底输入条上比细竖线更醒目。 */
  cursor: { glyph: '█', ascii: '|' },
  working: { glyph: '⁘', ascii: '*' },
  /** 折叠行的引导符：它说的是"这里还有你没看到的东西"。 */
  collapsed: { glyph: '⋯', ascii: '...' },
  /**
   * 助手回答的前缀符。
   *
   * 它与 `prompt` 成对存在：屏幕上滚过的东西只有两种来源——人说的和模型说的——
   * 而**它们必须一眼分得开**。两者各占一个符号，等于把这条区分刻进了每一行的第一列。
   */
  answer: { glyph: '●', ascii: '*' },
} as const;

/**
 * 用户那一行的底色与字色。**整行背景，不是方框**（design D4 第 2 条）。
 *
 * 方框在中英混排与长路径下会被撑破——本仓库此前已经踩过一次：审批面板在长路径下
 * 被拆成几列碎字。整行底色不受内容宽度影响：内容再长也只是多铺几行底色，
 * 而边框每多一个字都要重新算一次列宽。
 *
 * 蓝底白字而不是"暗一点的底色"：终端主题千差万别，一个"稍暗的灰"在浅色终端上
 * 与正文毫无区别，而蓝底白字在两种底色下都读得出来（同 `theme.ts` 文件头第 1 条）。
 */
export const USER_ROW = { background: 'blue', foreground: 'white' } as const;

/**
 * 对话区排版（render-hierarchy）。
 *
 * 数字是**列**（ink 的 margin/padding），不是像素。主轴与次要必须错开：
 * 次要若与主轴同 gutter，第一列又会被思考箭头 / 结局勾占满，对话重新变日志墙。
 */
export const LAYOUT = {
  /** 助手正文、工具/产出行相对左缘的缩进。 */
  gutter: 1,
  /** 思考、结局、冻结 note：比主轴再缩一档。 */
  metaGutter: 3,
  /** 用户行上边距——轮次边界靠它，不靠「上一轮碰巧有没有结局行」。 */
  userRowMarginTop: 2,
  /** 助手正文相对上一块（通常用户行）的上边距——避免底色条贴着 `●`。 */
  answerMarginTop: 1,
  /** 输入框与下方状态栏之间的空行。 */
  inputMarginBottom: 1,
} as const;

/**
 * 底部输入框（对齐参考 CLI）：相对纯黑底的**浅灰条** + 内边距 + 白块光标。
 *
 * 不用 ANSI `white` 整底——在不少主题里会刺眼或反相成一片雾；用固定灰阶 hex，
 * 在深色终端上稳定地「比黑底浅一档」。深/浅字色也固定，不跟主题调色板漂移。
 */
export const INPUT_ROW = {
  background: '#3a3a3a',
  foreground: '#ffffff',
  /** 引导符与占位：浅灰，压在灰底上可读、又不抢光标。 */
  muted: '#9a9a9a',
  paddingX: 2,
  paddingY: 1,
} as const;

/** 思考通道的引导符：折叠 / 展开。 */
export const REASONING_GLYPHS = {
  collapsed: { glyph: '▸', ascii: '>' },
  expanded: { glyph: '▾', ascii: 'v' },
} as const;

/**
 * 是否降级到纯 ASCII。
 *
 * 判据只有一条**显式开关**，不做平台嗅探：`process.platform === 'win32'` 里
 * 既有 Windows Terminal（宽字符完全正常）也有 conhost（不正常），按平台一刀切
 * 会让前者无谓地退化。让用户按自己实际的终端决定。
 */
export function asciiMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env.TOPOS_ASCII;
  return flag !== undefined && flag !== '' && flag !== '0';
}

export function badgeSymbol(badge: Badge, ascii: boolean): string {
  return ascii ? badge.ascii : badge.symbol;
}

export function categorySymbol(category: ToolCategory, ascii: boolean): string {
  const entry = CATEGORY_SYMBOLS[category];
  return ascii ? entry.ascii : entry.glyph;
}
