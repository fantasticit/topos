import { expect, it, vi } from 'vitest';
import { mergeReviewed } from '@/node/git-merge.js';
import { gitDifference } from '@/node/git-diff.js';
import { gitTarget } from '@/node/git-target.js';
import type { GitCommands } from '@/node/git.js';
import type { ExecutionDirectory } from '@/workspace.js';

vi.mock('@/node/git-diff.js', () => ({ gitDifference: vi.fn() }));
vi.mock('@/node/git-target.js', () => ({ gitTarget: vi.fn() }));

it('预览与冻结目标分支不一致时，任何暂存提交或合并都不得发生', async () => {
  vi.mocked(gitDifference).mockResolvedValue({
    fingerprint: 'review',
    targetBranch: 'main',
    targetHead: 'head',
    cleanTarget: true,
    files: [],
    patch: '',
    truncated: false,
  });
  vi.mocked(gitTarget).mockResolvedValue({
    targetBranch: 'other',
    targetHead: 'head',
    originalHead: 'head',
    originalBranch: 'other',
    cleanTarget: true,
    branches: ['main', 'other'],
  });
  const text = vi.fn(async () => '');
  const raw = vi.fn(async () => ({ code: 0 }));
  const git = {
    lock: async (_id: string, action: () => Promise<unknown>) => action(),
    text,
    raw,
  } as unknown as GitCommands;
  const directory = { git: { commonDir: '/repo/.git', worktree: '/tree' } } as ExecutionDirectory;
  await expect(mergeReviewed(git, directory, 'review')).rejects.toThrow();
  expect(text).not.toHaveBeenCalled();
  expect(raw).not.toHaveBeenCalled();
});
