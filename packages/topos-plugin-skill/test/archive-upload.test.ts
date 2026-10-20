import { appendFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { handleArchiveUpload } from '@/archive-upload.js';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, appendFile: vi.fn(actual.appendFile), mkdtemp: vi.fn(actual.mkdtemp) };
});

const scratch: string[] = [];

afterEach(async () => {
  vi.mocked(appendFile).mockReset();
  vi.mocked(mkdtemp).mockClear();
  await Promise.all(scratch.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

it('取消与分块写入重叠时等待写入并删除暂存目录', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-upload-race-test-'));
  scratch.push(home);
  const started = (await handleArchiveUpload({ home }, 'skill.archive-upload.begin', {
    name: 'charts.zip',
    size: 3,
  })) as { uploadId: string };
  const stagingDir = (await vi.mocked(mkdtemp).mock.results.at(-1)?.value) as string;
  expect(stagingDir).toContain('topos-skill-upload-');
  let release!: () => void;
  const realFs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  vi.mocked(appendFile).mockImplementationOnce(async (file, bytes) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await realFs.appendFile(file, bytes);
  });
  const append = handleArchiveUpload({ home }, 'skill.archive-upload.append', {
    uploadId: started.uploadId,
    index: 0,
    bytes: Buffer.from('abc').toString('base64'),
  });
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  const abort = handleArchiveUpload({ home }, 'skill.archive-upload.abort', {
    uploadId: started.uploadId,
  });
  release();
  await expect(append).resolves.toEqual({ uploadedBytes: 3 });
  await expect(abort).resolves.toEqual({ aborted: true });
  await expect(readdir(stagingDir)).rejects.toMatchObject({
    code: 'ENOENT',
  });
});
