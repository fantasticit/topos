export interface GitSubcommand {
  sub: string;
  args: string[];
  globalArgs: string[];
}

export function tokenizeShell(command: string): string[];
export function parseGitSubcommands(command: string): GitSubcommand[];
export function shouldBlock(
  command: string,
  currentBranch: string,
  branchForGitArgs?: (globalArgs: string[]) => string | null,
): string | null;
