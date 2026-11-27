import { describe, expect, it, vi } from 'vitest';
import { launchPty, type NativePty } from '@/node/pty-supervisor.js';

function fixture() {
  let onData: (data: string) => void = () => undefined;
  let onExit: (exit: { exitCode: number }) => void = () => undefined;
  const native: NativePty = {
    pid: 2147483647,
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(() => onExit({ exitCode: 137 })),
    onData(fn) {
      onData = fn;
      return { dispose() {} };
    },
    onExit(fn) {
      onExit = fn;
      return { dispose() {} };
    },
  };
  const output = vi.fn();
  const spawn = vi.fn(() => native);
  const options = {
    command: '/bin/sh',
    args: [],
    cwd: '/private/tmp',
    env: {},
    stdout: output,
    stderr: vi.fn(),
    pty: { columns: 80, rows: 24 },
  };
  return { native, spawn, output, options, emit: (text: string) => onData(text) };
}

describe('受控交互进程', () => {
  it('保持输入、尺寸和真实退出，并在停止后拒绝写入', async () => {
    const f = fixture();
    const handle = await launchPty(f.options, f.spawn);
    await handle.write('中文\n');
    handle.resize!(100, 30);
    f.emit('输出');
    expect(f.native.write).toHaveBeenCalledWith('中文\n');
    expect(f.native.resize).toHaveBeenCalledWith(100, 30);
    expect(Buffer.from(f.output.mock.calls[0]![0]).toString()).toBe('输出');
    await handle.stop();
    expect(await handle.exited).toEqual({ code: 137 });
    await expect(handle.write('迟到输入')).rejects.toThrow();
    expect(f.native.kill).toHaveBeenCalledTimes(1);
  });
  it('非法尺寸在启动前拒绝', async () => {
    const f = fixture();
    await expect(
      launchPty({ ...f.options, pty: { columns: 0, rows: 24 } }, f.spawn),
    ).rejects.toThrow();
    expect(f.spawn).not.toHaveBeenCalled();
  });
});
