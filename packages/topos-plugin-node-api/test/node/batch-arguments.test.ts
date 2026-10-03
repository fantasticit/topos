import { afterEach, describe, expect, it } from 'vitest';
import { validateBatchArguments } from '@/node/batch-arguments.js';

const platform = process.platform;
const pretend = (value: string) =>
  Object.defineProperty(process, 'platform', { value, configurable: true });
afterEach(() => pretend(platform));

/**
 * **这是一道注入闸。**
 *
 * Windows 上一个 `.cmd` / `.bat` 入口会把 `%*` 交给 cmd.exe 重新解释一遍，于是参数里的
 * 引号、`%`、`^`、`!` 能拼出第二条命令。同一份参数在原生 `.exe` 上是纯字节，不需要拦。
 *
 * 平台判断是这个函数唯一的环境依赖，其余全是字符串检查——把那一格换成 `win32` 之后
 * 跑到的就是真实分支。`test/node/windows-entry.test.ts` 在真实 Windows 上验证同一道闸
 * 确实拦住了 `safe"&&echo SHELL_INJECTION&&`。
 */
describe('Windows 批处理入口的参数闸', () => {
  it('非 Windows 上不拦：参数直接交给 execve，没有第二次解释', () => {
    pretend('darwin');

    expect(() =>
      validateBatchArguments('/usr/local/bin/codex', ['a"b', '%PATH%', 'c^']),
    ).not.toThrow();
  });

  it('Windows 上的原生可执行文件不拦，大小写都算', () => {
    pretend('win32');

    expect(() => validateBatchArguments('C:/tools/codex.EXE', ['a"b&&whoami'])).not.toThrow();
    expect(() => validateBatchArguments('C:/tools/codex.com', ['%PATH%'])).not.toThrow();
  });

  it('Windows 上的批处理入口挡下会被 cmd 重新解释的每一种参数', () => {
    pretend('win32');
    const dangerous = ['say "hi"', '%PATH%', 'a!b', 'a^b', 'a\r\n b', 'a\0b', 'C:\\dir\\'];

    for (const argument of dangerous) {
      expect(() => validateBatchArguments('codex.cmd', [argument])).toThrow();
    }
    // 危险字符出现在命令自身也一样挡。
    expect(() => validateBatchArguments('c:/to"ols/codex.cmd', ['ok'])).toThrow();
  });

  it('干净的参数照常放行，不把这道闸变成「Windows 上什么都传不了」', () => {
    pretend('win32');

    expect(() =>
      validateBatchArguments('codex.cmd', ['--model', 'gpt-5', 'C:/work space/repo']),
    ).not.toThrow();
  });
});
