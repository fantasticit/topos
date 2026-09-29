import { rm } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { createDesktopHost, startDaemon } from '@/main.js';

import { waitForAuditCleanup } from '@/../test/setup-audit-cleanup.js';
import { disposeTestHost, tempHome } from '@/../test/support.js';

describe('桌面宿主的 Office 预览装配', () => {
  it('PPTX 在 LibreOffice 之前走原件，其他 Office 文件仍显式使用受限转换器', async () => {
    const home = await tempHome();
    const converted: string[] = [];
    const daemon = await startDaemon({
      target: { home, userId: 'local' },
      officePreview: {
        convert: async (input) => {
          converted.push(new TextDecoder().decode(input.bytes));
          return new TextEncoder().encode('pdf');
        },
      },
    });
    try {
      const host = daemon.host;
      const stored = await host.process.blobs.put(new TextEncoder().encode('office'));
      const outcome = await host.process.preview.preview({
        kind: 'document',
        mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        name: 'deck.pptx',
        bytes: stored.bytes,
        digest: 'd'.repeat(64),
        locator: stored.locator,
      });

      expect(converted).toEqual([]);
      expect(outcome.preview?.resource).toEqual({
        locator: stored.locator,
        mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      });

      const document = await host.process.preview.preview({
        kind: 'document',
        mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        name: 'report.docx',
        bytes: stored.bytes,
        digest: 'e'.repeat(64),
        locator: stored.locator,
      });
      expect(converted).toEqual(['office']);
      expect(document.preview?.resource?.mediaType).toBe('application/pdf');
    } finally {
      await daemon.stop();
      try {
        await waitForAuditCleanup();
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    }
  });

  it('未注入转换器时仍注册无进程的 PPTX 直通提供方', async () => {
    const home = await tempHome();
    const host = createDesktopHost({ home, userId: 'local' });
    try {
      const outcome = await host.process.preview.preview({
        kind: 'document',
        mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        name: 'deck.pptx',
        bytes: 6,
        digest: 'd'.repeat(64),
        locator: 'source-office',
      });

      expect(outcome.preview?.resource?.mediaType).toBe(
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      );
      // 图片那一档**无条件装上**（不起进程、不碰本机可执行文件），所以它在这张表上。
      expect(host.process.preview.providers).toEqual([
        'pdf-direct@1',
        'pptx-direct@1',
        'image-thumbnail@1',
      ]);
    } finally {
      await disposeTestHost(host, home);
    }
  });
});
