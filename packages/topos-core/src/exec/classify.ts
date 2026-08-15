/**
 * 两类**正交**的失败归因（design D6）。
 *
 * - **运行器失败**：沙箱运行器自己没起来，命令**根本没执行**；
 * - **拒绝**：限制正常工作，并挡住了命令的某个动作。
 *
 * 判定顺序不可调换：
 *
 * > **先按整行精确相等剔除良性提示 → 再在剩余行内匹配致命签名 → 且退出码需过闸。**
 *
 * 运行器失败优先于拒绝判定。**仅凭非零退出码永远不能证明运行器失败。**
 *
 * ## 这套约束的来由（必须留在代码里）
 *
 * 某启动器在较旧 ABI 上于**每次**执行前打印一行良性提示。若把该前缀与任意非零
 * 退出码合取判为启动失败，则搜索工具「无匹配」的退出码 1 会被误报成沙箱不可用。
 *
 * **教训**：进程归因需要多个独立证据的合取，**共享前缀不是协议**；适配器必须保留
 * 下层接缝拥有的结构化错误，不得替换成自己最近的泛化分类。
 *
 * ## 已知且不打算掩盖的局限
 *
 * stderr 是**带内**归因通道：受限子进程可以故意伪造启动器的致命行与退出码，
 * 造成可用性与诊断层面的误判。收紧合取能防住意外碰撞，但**不能认证书写者**。
 * 带外状态协议是独立的加固项，不是沙箱绕过的修复。
 */
import type { ConfinedArgv, RunnerFailureRule } from './sandbox.js';

export interface ExecutionOutcome {
  /** 进程退出码；被信号杀死时为 `null`。 */
  readonly exitCode: number | null;
  readonly signal?: string | null | undefined;
  /** 原始错误输出。分类器**不改写它**，只从中挑出证据行。 */
  readonly stderr: string;
}

export const EXECUTION_VERDICTS = ['runner-failure', 'denied', 'ordinary'] as const;
export type ExecutionVerdict = (typeof EXECUTION_VERDICTS)[number];

export interface ExecutionAttribution {
  readonly verdict: ExecutionVerdict;
  /** 命中的证据行，**原样**取自 stderr（去掉行尾换行符）。无证据时为空数组。 */
  readonly evidence: readonly string[];
  /** 原始 stderr，一字不改地带回——归因是附加信息，不是对输出的重写。 */
  readonly stderr: string;
}

/** 分类所需的规则，正是 `confine()` 带回来的那两组。 */
export type ClassifierRules = Pick<ConfinedArgv, 'denialSignatures' | 'runnerFailureRules'>;

function splitLines(stderr: string): readonly string[] {
  return stderr.split(/\r?\n/).filter((line) => line !== '');
}

function linesContainingAny(
  lines: readonly string[],
  signatures: readonly string[],
): readonly string[] {
  return lines.filter((line) => signatures.some((signature) => line.includes(signature)));
}

/**
 * 退出码闸门。
 *
 * 规则声明了 `allowedExitCodes` 就必须精确落在其中（被信号杀死时 `exitCode` 为 `null`，
 * 不可能落在任何整数集合里）；没声明则退化为「非零」——它**只是闸门的一半**，
 * 另一半（致命签名）始终是必要条件。
 *
 * 退出码 0 一律不过闸：没启动起来的运行器不会报告成功，此时出现的「致命行」
 * 更可能是载荷自己打印的巧合或伪造。
 */
function passesExitGate(rule: RunnerFailureRule, exitCode: number | null): boolean {
  if (exitCode === 0) {
    return false;
  }
  if (rule.allowedExitCodes === undefined) {
    return true;
  }
  return exitCode !== null && rule.allowedExitCodes.includes(exitCode);
}

/** 第一步：按**整行精确相等**剔除良性提示。不是 `includes`——那正是当年误判的做法。 */
function dropInformational(lines: readonly string[], rule: RunnerFailureRule): readonly string[] {
  const benign = rule.informationalLines;
  if (benign === undefined || benign.length === 0) {
    return lines;
  }
  return lines.filter((line) => !benign.includes(line));
}

function matchRunnerFailure(
  lines: readonly string[],
  outcome: ExecutionOutcome,
  rules: readonly RunnerFailureRule[],
): readonly string[] {
  for (const rule of rules) {
    const remaining = dropInformational(lines, rule);
    const fatal = linesContainingAny(remaining, rule.fatalSignatures);
    if (fatal.length > 0 && passesExitGate(rule, outcome.exitCode)) {
      return fatal;
    }
  }
  return [];
}

/**
 * 归因一次执行。前台与后台执行共用**同一个**分类器：
 * 后台只是把分块收到的 stderr 拼起来再问一次，两条路径不允许各有一套判定。
 */
export function classifyExecution(
  outcome: ExecutionOutcome,
  rules: ClassifierRules,
): ExecutionAttribution {
  const lines = splitLines(outcome.stderr);

  const fatal = matchRunnerFailure(lines, outcome, rules.runnerFailureRules);
  if (fatal.length > 0) {
    // 运行器失败优先：命令根本没执行，与「限制挡住了它」是两回事。
    return { verdict: 'runner-failure', evidence: fatal, stderr: outcome.stderr };
  }

  // 拒绝方言只用当前后端声明的那一份；跨后端并集会声称某个后端根本不会产生的拒绝。
  const denials = linesContainingAny(lines, rules.denialSignatures);
  if (denials.length > 0) {
    return { verdict: 'denied', evidence: denials, stderr: outcome.stderr };
  }

  return { verdict: 'ordinary', evidence: [], stderr: outcome.stderr };
}
