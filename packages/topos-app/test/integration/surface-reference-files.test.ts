import { describe, expect, it, vi } from 'vitest';

import { surfaceReferenceFilesOf } from '@/app/composition/surface-reference-files.js';

describe('插件页面文件引用接线', () => {
  it('复用主任务输入区的工作区文件、会话产物、状态与刷新动作', () => {
    const onOpen = vi.fn();
    const result = surfaceReferenceFilesOf({
      workspaceFiles: {
        files: [
          { path: 'uploads/plan.md', name: 'plan.md' },
          { path: 'uploads/bad{name}.md', name: 'bad{name}.md' },
        ],
        status: 'ready',
        truncated: true,
        onOpen,
      },
      library: [
        {
          id: 'artifact-1',
          sessionId: 'session-1',
          name: 'review.md',
          kind: 'file',
          status: 'ready',
          mediaType: 'text/markdown',
          bytes: 20,
          createdAt: 1,
        },
      ],
      sessionId: 'session-1',
    });

    expect(result.referenceFiles).toEqual([
      { id: 'uploads/plan.md', name: 'plan.md', origin: 'workspace' },
      { id: 'artifact-1', name: 'review.md', origin: 'session' },
    ]);
    expect(result.referenceFilesHint).toEqual({
      status: 'ready',
      truncated: true,
      unreferenceable: 1,
    });
    expect(result.onOpenReferenceFiles).toBe(onOpen);
  });
});
