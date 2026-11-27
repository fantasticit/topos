import { expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { previewSkillArchive } from '@/surface/skill-surface-service.js';

it('上传预览在返回时才收到取消，仍丢弃已建立的预览且不安装', async () => {
  const abort = new AbortController();
  const callControl = vi.fn(async (method: string) => {
    if (method === 'skill.archive-upload.begin') {
      return { uploadId: 'upload' };
    }
    if (method === 'skill.archive-upload.append') {
      return { uploadedBytes: 4 };
    }
    if (method === 'skill.archive-upload.preview') {
      abort.abort();
      return { previewId: 'preview', kind: 'skill', items: [] };
    }
    return {};
  });
  await expect(
    previewSkillArchive(
      { callControl } as unknown as PluginSurfaceClient,
      new File(['test'], 'guide.zip'),
      { signal: abort.signal, onProgress: vi.fn(), onInstalling: vi.fn() },
    ),
  ).rejects.toThrow();
  expect(callControl).toHaveBeenCalledWith('skill.import.discard', { previewId: 'preview' });
  expect(callControl.mock.calls.some(([method]) => method === 'skill.archive-upload.finish')).toBe(
    false,
  );
});
