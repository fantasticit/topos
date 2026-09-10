export function basicFilesForPush(input: string, repoRoot: string, remoteName: string): string[];
export function runBasicChecksForPush(
  input: string,
  repoRoot: string,
  remoteName: string,
  execute?: (repoRoot: string, args: string[]) => void,
  write?: (message: string) => void,
): string[];
