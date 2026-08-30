import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ToolContext } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { createAppThemeTools } from '@/tools';
import { APP_THEME_CHOICES } from '@/config';
import { writeUserSkin } from '@/store';

describe('异步外观持久化', () => {
  it.each(['theme_apply', 'theme_typography'])('%s 在配置写入完成后才发布成功', async (name) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-theme-write-'));
    const timeline: string[] = [];
    let entered!: () => void;
    const writing = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tool = createAppThemeTools({
      home,
      ask: async () => ({ outcome: 'answered', choiceId: APP_THEME_CHOICES.yes }),
      appearance: {
        read: () => ({}),
        write: async () => {
          timeline.push('writing');
          entered();
          await barrier;
          timeline.push('written');
        },
      },
      onApplied: () => {
        timeline.push('applied');
      },
    }).find((item) => item.name === name);
    if (tool === undefined) {
      throw new Error('工具未注册。');
    }
    try {
      writeUserSkin(home, {
        schemaVersion: 1,
        id: 'local',
        name: '本地主题',
        origin: 'user',
        appearance: 'dark',
        hero: null,
        colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
      });
      const running = tool.execute(name === 'theme_apply' ? { id: 'local' } : { typeSize: 20 }, {
        policy: { mode: 'workspace-write', workspaceRoot: home },
      } as ToolContext);
      await Promise.race([
        writing,
        running.then(() => {
          throw new Error('工具没有等待配置写入。');
        }),
      ]);
      expect(timeline).toEqual(['writing']);
      release();
      expect((await running).ok).toBe(true);
      expect(timeline).toEqual(['writing', 'written', 'applied']);
    } finally {
      release();
      await rm(home, { recursive: true, force: true });
    }
  });
});
