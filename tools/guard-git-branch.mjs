#!/usr/bin/env node
/**
 * Agent PreToolUse 钩子：拦截在受保护分支（main）上的 git commit / push。
 *
 * 背景：rules/git-workflow.md 规定「禁止直接在 main 上 commit / push」，但此前纯靠
 * agent 自觉，无机器门禁。本钩子在 Bash 工具执行前读取 stdin 里的命令负载，若检测到
 * 会写入 main 的 commit / push，则 `exit 2` 阻断并把原因回灌给模型。
 *
 * 当前由 Claude Code 与 Codex 复用；其它端的纪律仍由 husky/CI/人审兜底
 *（见 coding-standards.md §1.7）。
 *
 * 逃生舱：确需在 main 上提交白名单操作（steering 规则 / CI 配置 / .gitignore / hotfix，
 * 见 git-workflow.md「允许的 main 直接操作」）时，设 `ALLOW_MAIN_GIT=1` 显式放行。
 *
 * 退出码：0 放行 / 非 git 上下文；2 阻断（stderr 原因回灌模型）。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PROTECTED_BRANCH = 'main';

/** 保留引号内空格并识别引号外命令分隔符。 */
export function tokenizeShell(command) {
  const tokens = [];
  let current = '';
  let quote = null;
  const pushCurrent = () => {
    if (current.length > 0) {
      tokens.push(current);
      current = '';
    }
  };

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (quote) {
      if (character === quote) {
        quote = null;
      } else if (character === '\\' && quote === '"' && index + 1 < command.length) {
        index += 1;
        current += command[index];
      } else {
        current += character;
      }
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
    } else if (character === '\\' && index + 1 < command.length) {
      index += 1;
      current += command[index];
    } else if (character === '&' && command[index + 1] === '&') {
      pushCurrent();
      tokens.push('&&');
      index += 1;
    } else if (character === '|' && command[index + 1] === '|') {
      pushCurrent();
      tokens.push('||');
      index += 1;
    } else if (character === ';' || character === '\n') {
      pushCurrent();
      tokens.push(character);
    } else if (/\s/.test(character)) {
      pushCurrent();
    } else {
      current += character;
    }
  }
  pushCurrent();
  return tokens;
}

/**
 * 一段命令如果是 `cd <路径>`，给出那个路径；否则给 `null`。
 *
 * **不带参数的 `cd`（回 home）与 `cd -`（回上一个目录）一律当作"不知道"**：它们指向
 * 哪儿不是这段静态分析答得出的，而猜错的方向可能是放行——这道门禁不该在猜。返回
 * `null` 就落回"当前分支"那条既有判据。
 */
function cdTarget(tokens) {
  if (tokens[0] !== 'cd') {
    return null;
  }
  const target = tokens[1];
  if (target === undefined || target === '-' || target.startsWith('-')) {
    return null;
  }
  return target;
}

/**
 * 把可能的复合命令拆成各 Git 子命令，并保留 `-C` 等全局参数。
 *
 * **前导的 `cd` 会被当成隐含的 `-C`。** 本仓强制每项工作独占 worktree
 * （rules/git-workflow.md），于是 `cd <worktree> && git commit` 是那个工作流下最自然的
 * 写法；而钩子进程的 cwd 恒为项目根，不认这个 `cd` 的话，判定读到的永远是主仓库的分支。
 * 两个方向都会错，其中一个是真的洞：从一棵 feature worktree 里 `cd <主仓库> && git commit`
 * 会被读成"在 feature 分支上提交"而放行，**而拦住它正是这道门禁存在的唯一理由**。
 *
 * 注入发生在这一层，判定那一层（{@link shouldBlock}）因此一个字都不用改——它本来就会
 * 对非空的 `globalArgs` 去问目标仓库的分支。**显式写出来的 `-C` 优先**：那是调用方明说
 * 的操作对象，而 `cd` 只是它之前待过的地方。
 *
 * @param {string} command
 * @returns {Array<{ sub: string, args: string[], globalArgs: string[] }>}
 */
export function parseGitSubcommands(command) {
  const result = [];
  const allTokens = tokenizeShell(command);
  const segments = [];
  let segment = [];
  for (const token of allTokens) {
    if (['&&', '||', ';', '\n'].includes(token)) {
      segments.push(segment);
      segment = [];
    } else {
      segment.push(token);
    }
  }
  segments.push(segment);

  // 「此刻在哪个目录」随命令顺序推进，**只对它后面的段生效**：`cd` 之前那条 git
  // 仍然在原来的目录里跑，追溯上去会把它按错误的仓库判。
  let cwd = null;
  for (const tokens of segments) {
    const moved = cdTarget(tokens);
    if (moved !== null) {
      cwd = moved;
    }
    const gitIndex = tokens.indexOf('git');
    if (gitIndex === -1) {
      continue;
    }
    let i = gitIndex + 1;
    const globalArgs = [];
    while (i < tokens.length) {
      const token = tokens[i];
      if (['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(token)) {
        const value = tokens[i + 1];
        if (!value) {
          break;
        }
        globalArgs.push(token, value);
        i += 2;
        continue;
      }
      if (token.startsWith('-')) {
        globalArgs.push(token);
        i += 1;
        continue;
      }
      break;
    }
    if (i < tokens.length) {
      // 显式 `-C` 优先：那是调用方明说的操作对象，`cd` 只是它之前待过的地方。
      const implied = cwd !== null && !globalArgs.includes('-C') ? ['-C', cwd] : [];
      result.push({
        sub: tokens[i],
        args: tokens.slice(i + 1),
        globalArgs: [...implied, ...globalArgs],
      });
    }
  }
  return result;
}

/**
 * 判定一条命令是否应被阻断。纯函数，便于单测。
 * @param {string} command  待执行的 shell 命令
 * @param {string} currentBranch  当前所在分支
 * @param {(globalArgs: string[]) => string | null} branchForGitArgs 解析 Git 全局参数指向仓库的分支
 * @returns {string | null}  需阻断时返回原因文案，否则返回 null
 */
export function shouldBlock(command, currentBranch, branchForGitArgs = () => null) {
  for (const { sub, args, globalArgs } of parseGitSubcommands(command)) {
    const commandBranch = globalArgs.length > 0 ? branchForGitArgs(globalArgs) : currentBranch;
    if (sub === 'commit' && !args.includes('--dry-run')) {
      if (commandBranch === PROTECTED_BRANCH) {
        return `禁止在受保护分支 ${PROTECTED_BRANCH} 上直接 commit。请先切到 feature 分支（feat/* | fix/* | refactor/*）。`;
      }
    }
    if (sub === 'push' && !args.includes('--dry-run') && !args.includes('-n')) {
      const bulkPushOptions = ['--all', '--branches', '--mirror'];
      const bulkPushOption = args.find(
        (argument) =>
          argument.length > 2 &&
          argument.startsWith('--') &&
          bulkPushOptions.some((option) => option.startsWith(argument)),
      );
      if (bulkPushOption) {
        return `禁止使用 ${bulkPushOption} 批量 push：它可能绕过 ${PROTECTED_BRANCH} 分支保护与逐 HEAD 审查。请只推送当前 feature 分支。`;
      }
      const positionals = args.filter((a) => !a.startsWith('-'));
      const refspecs = positionals.slice(1); // positionals[0] 是 remote
      const targetsMain = refspecs.some((rs) => {
        const dest = rs.includes(':') ? rs.split(':')[1] : rs;
        const implicitMainTarget =
          !rs.includes(':') &&
          commandBranch === PROTECTED_BRANCH &&
          ['HEAD', PROTECTED_BRANCH, `refs/heads/${PROTECTED_BRANCH}`].includes(rs);
        return (
          dest === PROTECTED_BRANCH ||
          dest === `refs/heads/${PROTECTED_BRANCH}` ||
          implicitMainTarget
        );
      });
      if (targetsMain) {
        return `禁止 push 到中心仓 ${PROTECTED_BRANCH}。请推送 feature 分支并通过 PR 合并。`;
      }
      if (refspecs.length === 0 && commandBranch === PROTECTED_BRANCH) {
        return `禁止在 ${PROTECTED_BRANCH} 上直接 push。请切到 feature 分支并通过 PR 合并。`;
      }
    }
  }
  return null;
}

function readCommandFromPayload() {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    return null;
  }
  try {
    const command = JSON.parse(raw)?.tool_input?.command;
    return typeof command === 'string' && command.length > 0 ? command : null;
  } catch {
    return null;
  }
}

function gitBranch(globalArgs = []) {
  const out = spawnSync('git', [...globalArgs, 'rev-parse', '--abbrev-ref', 'HEAD'], {
    encoding: 'utf8',
  });
  if (out.status !== 0) {
    return null;
  }
  return out.stdout.trim();
}

// 仅在作为脚本直接运行时执行 IO；被 import 时只导出纯函数（供单测）。
if (process.argv[1] && process.argv[1].endsWith('guard-git-branch.mjs')) {
  if (process.env.ALLOW_MAIN_GIT === '1') {
    process.exit(0);
  }
  const command = readCommandFromPayload();
  const branch = command ? gitBranch() : null;
  if (!command || !branch) {
    process.exit(0);
  }
  const reason = shouldBlock(command, branch, gitBranch);
  if (reason) {
    process.stderr.write(`${reason}\n（确需在 main 上做白名单操作时设 ALLOW_MAIN_GIT=1 放行。）\n`);
    process.exit(2);
  }
  process.exit(0);
}
