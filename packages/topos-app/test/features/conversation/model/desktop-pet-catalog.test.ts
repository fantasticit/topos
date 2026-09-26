import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DESKTOP_PET,
  DESKTOP_PETS,
  DESKTOP_PET_V1,
  desktopPetChoices,
} from '@/features/conversation/model/desktop-pet-catalog.js';

describe('桌宠版本目录', () => {
  it('保留当前桌宠为第一版和默认版本', () => {
    expect(DEFAULT_DESKTOP_PET).toBe(DESKTOP_PET_V1);
    expect(DESKTOP_PETS.map((pet) => pet.id)).toEqual([
      'xiaoda-v1',
      'mai-senpai',
      'obsidian-bunny',
      'cyber-succubus',
      'crimson-fox-agent',
      'nocturne-catgirl',
      'urban-witch',
      'azure-muse',
      'crimson-reverie',
      'rose-maid',
      'neon-rose',
      'blush-lady',
      'astral-weaver',
      'obsidian-secretary',
      'midnight-diva',
      'neon-agent',
      'crimson-hostess',
      'rain-detective',
      'starship-medic',
      'demon-manager',
      'lazy-landlady',
    ]);
    expect(DESKTOP_PET_V1.id).toBe('xiaoda-v1');
    expect(DESKTOP_PET_V1.version).toBe(1);
  });

  it('内置宠物与用户目录同 ID 时只保留内置版本', () => {
    const choices = desktopPetChoices([
      {
        id: 'mai-senpai',
        name: '用户目录中的旧副本',
        description: '旧副本',
        origin: 'user',
        spriteVersionNumber: 2,
        columns: 8,
        rows: 11,
        cellWidth: 192,
        cellHeight: 208,
        spritesheet: 'data:image/webp;base64,UklGRg==',
      },
    ]);

    expect(choices.filter((pet) => pet.id === 'mai-senpai')).toHaveLength(1);
    expect(choices.find((pet) => pet.id === 'mai-senpai')?.name).toBe('麻衣学姐');
  });

  it('V1 继续使用原有站姿、坐姿和六帧运行素材', () => {
    expect(DESKTOP_PET_V1.assets.idle).toContain('xiaoda-pet.png');
    expect(DESKTOP_PET_V1.assets.sitting).toContain('xiaoda-pet-sitting.png');
    expect(DESKTOP_PET_V1.assets.working).toHaveLength(6);
    expect(DESKTOP_PET_V1.assets.working[0]).toContain('xiaoda-pet-working-01.png');
    expect(DESKTOP_PET_V1.assets.working[5]).toContain('xiaoda-pet-working-06.png');
  });
});
