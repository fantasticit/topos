import type { InstalledDesktopPet } from '@/features/preferences/model/desktop-pet-catalog.js';

import crimsonFoxAgent from './assets/pets/crimson-fox-agent.webp';
import cyberSuccubus from './assets/pets/cyber-succubus.webp';
import maiSenpai from './assets/pets/mai-senpai.webp';
import nocturneCatgirl from './assets/pets/nocturne-catgirl.webp';
import obsidianBunny from './assets/pets/obsidian-bunny.webp';
import urbanWitch from './assets/pets/urban-witch.webp';

function previewPet(
  id: string,
  name: string,
  description: string,
  spritesheet: string,
): InstalledDesktopPet {
  return {
    id,
    name,
    description,
    spritesheet,
    origin: 'user',
    spriteVersionNumber: 2,
    columns: 8,
    rows: 11,
    cellWidth: 192,
    cellHeight: 208,
  };
}

/** 已完成的六只宠物；整壳预览与真实宿主清单使用同一套 v2 包字段。 */
export const PREVIEW_PETS: readonly InstalledDesktopPet[] = [
  previewPet('mai-senpai', '麻衣学姐', '冷静温柔、会陪伴任务节奏的 Q 版像素桌宠。', maiSenpai),
  previewPet('obsidian-bunny', '黑曜兔姬', '冷艳、从容的成年黑曜舞台兔姬。', obsidianBunny),
  previewPet('cyber-succubus', '赛博魅魔', '神秘、自信的成年未来系魅魔。', cyberSuccubus),
  previewPet('crimson-fox-agent', '红狐特工', '敏捷、优雅的成年红狐特工。', crimsonFoxAgent),
  previewPet('nocturne-catgirl', '暗夜猫娘', '俏皮、敏捷的成年夜行猫娘。', nocturneCatgirl),
  previewPet('urban-witch', '都市魔女', '知性、优雅的成年都市魔女。', urbanWitch),
];
