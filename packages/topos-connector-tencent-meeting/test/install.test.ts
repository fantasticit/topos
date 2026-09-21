import { mkdtemp, rm, readdir, writeFile, readFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { ensureMeeting } from '@/install.js';
import { createHash } from 'node:crypto';
import { meetingRelease } from '@/release.js';

it('下载内容被篡改时不安装并清理暂存目录，未知平台不借用其他二进制', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topos-meeting-install-'));
  try {
    const fetcher = vi.fn().mockResolvedValue(Buffer.from('bad archive'));
    await expect(ensureMeeting(root, new AbortController().signal, fetcher)).rejects.toThrow();
    expect(await readdir(join(root, 'tmeet'))).toEqual([]);
    expect(meetingRelease('win32', 'x64').binary).toBe('tmeet-Windows-x86_64.exe');
    expect(() => meetingRelease('win32', 'arm64')).toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('实际随包组件可以安装，缓存损坏后从归档恢复原始二进制', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topos-meeting-real-'));
  try {
    const signal = new AbortController().signal;
    const binary = await ensureMeeting(root, signal);
    expect(
      createHash('sha256')
        .update(await readFile(binary))
        .digest('hex'),
    ).toBe(meetingRelease().binaryChecksum);
    // 替换缓存内容，不依赖操作系统允许原地改写刚执行过的二进制。
    const corrupt = `${binary}.corrupt`;
    await writeFile(corrupt, 'corrupt');
    await rename(corrupt, binary);
    const restored = await ensureMeeting(root, signal);
    expect(
      createHash('sha256')
        .update(await readFile(restored))
        .digest('hex'),
    ).toBe(meetingRelease().binaryChecksum);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
