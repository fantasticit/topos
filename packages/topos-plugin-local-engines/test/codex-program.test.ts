/**
 * 「这个命令是不是某款 CLI」只有一处判别：私有配置目录、专有安装目录与检查请求的程序标识
 * 都按它认程序，路径写法（目录、Windows 分隔符、扩展名、大小写）不影响结论。
 */
import { describe, expect, it } from 'vitest';

import { isCodexCommand, programNameOf } from '@/codex-program.js';

describe('按命令认程序', () => {
  it.each([
    ['codex', 'codex'],
    ['/usr/local/bin/codex', 'codex'],
    ['C:\\Users\\me\\AppData\\Local\\Programs\\codex.exe', 'codex'],
    ['codex.cmd', 'codex'],
    ['/opt/bin/Claude', 'claude'],
  ])('%s 认作 %s', (command, name) => {
    expect(programNameOf(command)).toBe(name);
  });

  it('只有名字恰好是 codex 的命令才算 Codex', () => {
    expect(isCodexCommand('/Applications/X.app/Contents/MacOS/codex')).toBe(true);
    expect(isCodexCommand('C:\\bin\\CODEX.EXE')).toBe(true);
    expect(isCodexCommand('/usr/local/bin/codex-old')).toBe(false);
    expect(isCodexCommand('/usr/local/codex/bin/claude')).toBe(false);
  });
});
