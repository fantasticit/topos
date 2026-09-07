import { mkdtemp, mkdir, writeFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { clearLarkProfile } from '@/connectors/lark-cli/cleanup.js';
import { larkDirectory } from '@/connectors/lark-cli/client.js';
const run = vi.hoisted(() => vi.fn().mockResolvedValue(''));
vi.mock('@/connectors/lark-cli/process.js', () => ({ runLark: run }));
it('清理授权调用官方凭据删除并移除配置；损坏配置拒绝清理', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lark-clean-'));
  const directory = larkDirectory(root, '00000000-0000-4000-8000-000000000001');
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'config.json'), 'invalid');
    await expect(clearLarkProfile(root, '00000000-0000-4000-8000-000000000001')).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    await writeFile(join(directory, 'config.json'), JSON.stringify({ apps: [{ id: 'app' }] }));
    await clearLarkProfile(root, '00000000-0000-4000-8000-000000000001');
    expect(run).toHaveBeenCalledWith(['config', 'remove'], expect.objectContaining({ directory }));
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
