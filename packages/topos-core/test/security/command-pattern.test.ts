import { describe, expect, it } from 'vitest';
import {
  commandGlobMatches,
  parseApprovalCommands,
  suggestCommandPatterns,
  validCommandPatterns,
} from '@/security/command-pattern';

describe('命令通配与保守语法', () => {
  it('全值匹配且尾部空格通配保留命令词边界', () => {
    expect(commandGlobMatches('git status *', 'git status')).toBe(true);
    expect(commandGlobMatches('git status *', 'git status --short')).toBe(true);
    expect(commandGlobMatches('git status *', 'git statusx')).toBe(false);
    expect(commandGlobMatches('git * main', 'git diff main')).toBe(true);
    expect(commandGlobMatches('echo file?.txt', 'echo file1.txt')).toBe(true);
    expect(commandGlobMatches('echo file?.txt', 'echo file12.txt')).toBe(false);
    expect(commandGlobMatches('echo a.b', 'echo axb')).toBe(false);
  });
  it('复合命令逐项解析且保留引号里的分隔符', () => {
    expect(
      parseApprovalCommands(
        "Get-Content 'a;b' | Select-Object Name; git status && git diff\nWrite-Output ok",
        'powershell',
      ),
    ).toEqual([
      "Get-Content 'a;b'",
      'Select-Object Name',
      'git status',
      'git diff',
      'Write-Output ok',
    ]);
    expect(
      suggestCommandPatterns(
        "Get-Content 'a'; Get-ChildItem src | Select-Object Name",
        'powershell',
      ),
    ).toEqual(['Get-Content *', 'Get-ChildItem *', 'Select-Object *']);
    expect(
      suggestCommandPatterns('git status --short; pnpm run build --filter app', 'bash'),
    ).toEqual(['git status *', 'pnpm run build *']);
    expect(
      suggestCommandPatterns('git.exe status --short; pnpm.cmd run build', 'powershell'),
    ).toEqual(['git.exe status *', 'pnpm.cmd run build *']);
  });
  it.each([
    'jobs -x printf review-probe',
    "test -v 'BASH_VERSINFO[$(printf review-probe)]'",
    'coproc echo review-probe',
    "declare -a 'a[$(printf review-probe)]=1'",
    "let 'a[$(printf review-probe)]=1'",
    "printf -v 'a[$(printf review-probe)]' value",
    "mapfile -C 'printf review-probe'",
    'echo $(rm file)',
    'echo `whoami`',
    'echo $HOME',
    'cat a > b',
    'cat a < b',
    'cat a & rm b',
    'echo hi # ignored',
    'echo "$(whoami)"',
    'echo "`whoami`"',
    'cd /tmp; cat a',
    'Set-Location C:/temp; Get-Content a',
    'bash -c "rm a"',
    'powershell -Command "Remove-Item a"',
    'find . -exec rm {} ;',
    'Get-Item @(a,b)',
    "echo 'unterminated",
    'echo a ||| echo b',
    'echo a\\; rm b',
    'echo a;; rm b',
  ])('不为动态或无法可靠解释的命令生成允许模式：%s', (command) => {
    expect(suggestCommandPatterns(command, 'bash')).toBeUndefined();
  });
  it('限制模式集合规模与明确命令词，不接受正则或全局通配', () => {
    expect(validCommandPatterns(['git status *', 'Get-Content *'])).toBe(true);
    for (const patterns of [[], ['*'], ['git*'], ['git *; rm *'], ['^git .*'], ['echo\n*']]) {
      expect(validCommandPatterns(patterns)).toBe(false);
    }
  });
});
