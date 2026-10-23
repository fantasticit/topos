/**
 * **一位成员没跑成时，用户读到的那段话。**
 *
 * 单独成一个模块而不是留在 `member.ts` 里，是因为它是**纯文本拼接**：拿得出来单独测，
 * 就不必为了守一段措辞去起一次真实的成员运行。
 *
 * ## 修的是什么
 *
 * 现场原文（`work/blackboard/events-00000.jsonl`，逐字）：
 *
 * ```
 * （未正常收尾：成员执行时出错：Claude Code 的这一轮被中断，结论没能交回。。这一条工作项
 *   没有产出，可重新指派给该成员，或改交给另一位。）
 * ```
 *
 *  - **双句号**：执行方那句话已经收了尾，这一层又补一个「。」；
 *  - **同一件事说三遍**：「重新指派」在一段话里出现三次；
 *  - **唯一产出被括号降级**：跑砸时结论是空串，这段话是这一轮唯一的产出，
 *    却被无条件套进「（未正常收尾：…）」——括号是次要信息的记号。
 *
 * ## 分工
 *
 * **发生了什么 · 为什么**由执行方给（本机命令行那句原话、模型的报错、轮数到顶……），
 * **下一步**由这一层给——只有团队这一侧知道「重新指派」这个动作存在。各说一遍，不重复。
 * 判据见 `control/rules/user-facing-copy.md`：一个第一次打开这个产品的企业用户，读完知不知道
 * 下一步该做什么。
 */

/**
 * 一句话的**终止标点**。中英文都要认：执行方那句原话可能来自英文命令行。
 *
 * 逗号与分号也在里面——它们出现在句尾时同样不该再跟一个句号。
 */
const TRAILING_PUNCTUATION = /[。．.！!？?；;，,、\s]+$/u;

/**
 * 把一段话收成一句：**先削掉尾巴上的标点，再补一个句号**。
 *
 * 顺序不能反。反过来（直接补句号）拼出来的正是现场那句「结论没能交回。。这一条」——
 * 而那段原话来自另一个包，这一层无从假定它收没收尾。
 */
function sentence(text: string): string {
  const trimmed = text.trim().replace(TRAILING_PUNCTUATION, '');
  return trimmed === '' ? '' : `${trimmed}。`;
}

/**
 * 这一层唯一负责的那一段：**下一步**。与详情无关，因此是常量——它出现两次就是缺陷，
 * 用例正是这么判的。
 *
 * **按有没有部分结论分两句**：从前无条件说「这一项没有产出」，而成员跑到一半被停时
 * `summary` 并不空，黑板上那条就成了「以下是结论……这一项没有产出」。「重新指派」也不写了：
 * 工作项没有改派入口（`work_update` 不收 `assignee`），能做的只有新建一项。
 */
const NEXT_STEP_EMPTY = '这一项没有产出；需要继续就新建一项指派给该成员或其他成员。';
const NEXT_STEP_PARTIAL = '这一项未完成，成员已交回部分结论；需要继续就新建一项。';

/**
 * 一条成员失败说明的完整正文：**发生了什么 · 为什么 · 下一步**。
 *
 * @param detail 执行方给出的那句话（含它自己知道的原因），收没收尾都行。
 * @param summary 成员到此为止交回的结论；空（或不给）即这一项没有产出。
 */
export function memberFailureReason(detail: string, summary = ''): string {
  const said = sentence(detail);
  const next = summary.trim() === '' ? NEXT_STEP_EMPTY : NEXT_STEP_PARTIAL;
  return said === '' ? `成员未能完成这一项。${next}` : `${said}${next}`;
}

/**
 * 黑板上那一条的正文。
 *
 * **没有结论时，说明本身就是这一条的正文**——它是这一轮唯一的产出，不该被括号降级成
 * 一句旁注。有结论时它排在结论之后，那时它才真的是补充说明。
 */
export function memberBoardBody(summary: string, reason: string | undefined): string {
  const said = summary.trim();
  if (reason === undefined) {
    return said;
  }
  const note = reason.trim();
  if (said === '') {
    return note;
  }
  return `${said}\n\n${note}`;
}
