import idleImage from '@/assets/xiaoda-pet.png';
import sittingImage from '@/assets/xiaoda-pet-sitting.png';
import workingFrame01 from '@/assets/xiaoda-pet-working-01.png';
import workingFrame02 from '@/assets/xiaoda-pet-working-02.png';
import workingFrame03 from '@/assets/xiaoda-pet-working-03.png';
import workingFrame04 from '@/assets/xiaoda-pet-working-04.png';
import workingFrame05 from '@/assets/xiaoda-pet-working-05.png';
import workingFrame06 from '@/assets/xiaoda-pet-working-06.png';
import crimsonFoxAgent from '@/assets/pets/crimson-fox-agent.webp';
import cyberSuccubus from '@/assets/pets/cyber-succubus.webp';
import maiSenpai from '@/assets/pets/mai-senpai.webp';
import nocturneCatgirl from '@/assets/pets/nocturne-catgirl.webp';
import obsidianBunny from '@/assets/pets/obsidian-bunny.webp';
import urbanWitch from '@/assets/pets/urban-witch.webp';
import { BRAND_NAME } from '@/shared/lib/brand.js';

/** 桌宠可扩展，但绝不替换固定品牌 Logo 与 App Icon。 */
export const DESKTOP_PET_V1 = {
  id: 'xiaoda-v1',
  name: `${BRAND_NAME}桌宠`,
  version: 1,
  assets: {
    idle: idleImage,
    sitting: sittingImage,
    working: [
      workingFrame01,
      workingFrame02,
      workingFrame03,
      workingFrame04,
      workingFrame05,
      workingFrame06,
    ],
  },
} as const;

export interface AnimatedDesktopPet {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly origin: 'builtin' | 'user';
  readonly spriteVersionNumber: 2;
  readonly columns: 8;
  readonly rows: 11;
  readonly cellWidth: 192;
  readonly cellHeight: 208;
  readonly spritesheet: string;
}

export interface InstalledDesktopPet extends AnimatedDesktopPet {
  readonly origin: 'user';
}

export type DesktopPetChoice = typeof DESKTOP_PET_V1 | AnimatedDesktopPet;

function builtInPet(
  id: string,
  name: string,
  description: string,
  spritesheet: string,
): AnimatedDesktopPet {
  return {
    id,
    name,
    description,
    spritesheet,
    origin: 'builtin',
    spriteVersionNumber: 2,
    columns: 8,
    rows: 11,
    cellWidth: 192,
    cellHeight: 208,
  };
}

export const BUILT_IN_ANIMATED_PETS = [
  builtInPet('mai-senpai', '麻衣学姐', '冷静温柔、会陪伴任务节奏的 Q 版像素桌宠。', maiSenpai),
  builtInPet('obsidian-bunny', '黑曜兔姬', '冷艳、从容的成年黑曜舞台兔姬。', obsidianBunny),
  builtInPet('cyber-succubus', '赛博魅魔', '神秘、自信的成年未来系魅魔。', cyberSuccubus),
  builtInPet('crimson-fox-agent', '红狐特工', '敏捷、优雅的成年红狐特工。', crimsonFoxAgent),
  builtInPet('nocturne-catgirl', '暗夜猫娘', '俏皮、敏捷的成年夜行猫娘。', nocturneCatgirl),
  builtInPet('urban-witch', '都市魔女', '知性、优雅的成年都市魔女。', urbanWitch),
] as const;

export function isInstalledDesktopPet(pet: DesktopPetChoice): pet is AnimatedDesktopPet {
  return 'spritesheet' in pet;
}

export const DESKTOP_PETS: readonly DesktopPetChoice[] = [
  DESKTOP_PET_V1,
  ...BUILT_IN_ANIMATED_PETS,
];
export const DEFAULT_DESKTOP_PET = DESKTOP_PET_V1;

export function desktopPetChoices(
  installedPets: readonly InstalledDesktopPet[],
): readonly DesktopPetChoice[] {
  const builtInIds = new Set(DESKTOP_PETS.map((pet) => pet.id));
  return [...DESKTOP_PETS, ...installedPets.filter((pet) => !builtInIds.has(pet.id))];
}

export function desktopPetById(
  id: string,
  installedPets: readonly InstalledDesktopPet[],
): DesktopPetChoice | undefined {
  return desktopPetChoices(installedPets).find((pet) => pet.id === id);
}
