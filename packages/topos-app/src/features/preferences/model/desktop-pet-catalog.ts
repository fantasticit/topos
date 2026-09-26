import idleImage from '@/assets/xiaoda-pet.png';
import sittingImage from '@/assets/xiaoda-pet-sitting.png';
import workingFrame01 from '@/assets/xiaoda-pet-working-01.png';
import workingFrame02 from '@/assets/xiaoda-pet-working-02.png';
import workingFrame03 from '@/assets/xiaoda-pet-working-03.png';
import workingFrame04 from '@/assets/xiaoda-pet-working-04.png';
import workingFrame05 from '@/assets/xiaoda-pet-working-05.png';
import workingFrame06 from '@/assets/xiaoda-pet-working-06.png';
import astralWeaver from '@/assets/pets/astral-weaver.webp';
import astralWeaverHalo from '@/assets/pets/aura/astral-weaver-halo.webp';
import astralWeaverParticles from '@/assets/pets/aura/astral-weaver-particles.webp';
import azureMuseHalo from '@/assets/pets/aura/azure-muse-halo.webp';
import azureMuseParticles from '@/assets/pets/aura/azure-muse-particles.webp';
import blushLadyHalo from '@/assets/pets/aura/blush-lady-halo.webp';
import blushLadyParticles from '@/assets/pets/aura/blush-lady-particles.webp';
import crimsonReverieHalo from '@/assets/pets/aura/crimson-reverie-halo.webp';
import crimsonReverieParticles from '@/assets/pets/aura/crimson-reverie-particles.webp';
import neonRoseHalo from '@/assets/pets/aura/neon-rose-halo.webp';
import neonRoseParticles from '@/assets/pets/aura/neon-rose-particles.webp';
import roseMaidHalo from '@/assets/pets/aura/rose-maid-halo.webp';
import roseMaidParticles from '@/assets/pets/aura/rose-maid-particles.webp';
import azureMuse from '@/assets/pets/azure-muse.webp';
import blushLady from '@/assets/pets/blush-lady.webp';
import crimsonFoxAgent from '@/assets/pets/crimson-fox-agent.webp';
import crimsonReverie from '@/assets/pets/crimson-reverie.webp';
import cyberSuccubus from '@/assets/pets/cyber-succubus.webp';
import astralWeaverHd from '@/assets/pets/hd/astral-weaver.webp';
import azureMuseHd from '@/assets/pets/hd/azure-muse.webp';
import blushLadyHd from '@/assets/pets/hd/blush-lady.webp';
import crimsonReverieHd from '@/assets/pets/hd/crimson-reverie.webp';
import neonRoseHd from '@/assets/pets/hd/neon-rose.webp';
import roseMaidHd from '@/assets/pets/hd/rose-maid.webp';
import maiSenpai from '@/assets/pets/mai-senpai.webp';
import neonRose from '@/assets/pets/neon-rose.webp';
import nocturneCatgirl from '@/assets/pets/nocturne-catgirl.webp';
import obsidianBunny from '@/assets/pets/obsidian-bunny.webp';
import roseMaid from '@/assets/pets/rose-maid.webp';
import urbanWitch from '@/assets/pets/urban-witch.webp';
import {
  BUILT_IN_SMOOTH_BLOCKED_BLEND_FRAMES,
  BUILT_IN_SMOOTH_ROWS,
} from '@/features/preferences/model/desktop-pet-smooth-rows.js';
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
  /** 常规图集：设置页预览与列表缩略图使用，多只宠物同时渲染也不会撑爆解码内存。 */
  readonly spritesheet: string;
  /**
   * 同一 8×11 网格的整数倍像素密度图集，仅供已启用的桌宠使用。逻辑格仍是 192×208，
   * 渲染按百分比定位，因此换图不改变帧注册位置。缺省时回退到 `spritesheet`。
   */
  readonly hdSpritesheet?: string | undefined;
  /** 主题光效：宠物身后的光晕与粒子两层素材，任务运行与互动时点亮；缺省时使用通用任务光效。 */
  readonly aura?: DesktopPetAura | undefined;
  /** 补帧条带（S6）：row 0–8 各一条 3 倍帧的横向 WebP，仅启用中的内置宠物使用。 */
  readonly smoothRows?: readonly string[] | undefined;
  /** 已具备同源动作条带的内置宠物，可在现有 RIFE 帧之间做 GPU 连续补间。 */
  readonly smoothFrameInterpolation?: true | undefined;
  /** 各动作行中被 RIFE 重影门槛拒绝、必须保持硬切的条带帧索引。 */
  readonly smoothBlockedBlendFrames?: readonly (readonly number[])[] | undefined;
}

export interface DesktopPetAura {
  readonly halo: string;
  readonly particles: string;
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
  extras: Pick<AnimatedDesktopPet, 'hdSpritesheet' | 'aura' | 'smoothFrameInterpolation'> = {},
): AnimatedDesktopPet {
  return {
    id,
    name,
    description,
    spritesheet,
    ...(extras.hdSpritesheet === undefined ? {} : { hdSpritesheet: extras.hdSpritesheet }),
    ...(extras.aura === undefined ? {} : { aura: extras.aura }),
    ...(extras.smoothFrameInterpolation === undefined
      ? {}
      : { smoothFrameInterpolation: extras.smoothFrameInterpolation }),
    ...(BUILT_IN_SMOOTH_ROWS[id] === undefined ? {} : { smoothRows: BUILT_IN_SMOOTH_ROWS[id] }),
    ...(BUILT_IN_SMOOTH_BLOCKED_BLEND_FRAMES[id] === undefined
      ? {}
      : { smoothBlockedBlendFrames: BUILT_IN_SMOOTH_BLOCKED_BLEND_FRAMES[id] }),
    origin: 'builtin',
    spriteVersionNumber: 2,
    columns: 8,
    rows: 11,
    cellWidth: 192,
    cellHeight: 208,
  };
}

export const BUILT_IN_ANIMATED_PETS = [
  builtInPet('mai-senpai', '麻衣学姐', '冷静温柔、会陪伴任务节奏的高清桌宠。', maiSenpai, {
    smoothFrameInterpolation: true,
  }),
  builtInPet('obsidian-bunny', '黑曜兔姬', '冷艳、从容的成年黑曜舞台兔姬。', obsidianBunny, {
    smoothFrameInterpolation: true,
  }),
  builtInPet('cyber-succubus', '赛博魅魔', '神秘、自信的成年未来系魅魔。', cyberSuccubus, {
    smoothFrameInterpolation: true,
  }),
  builtInPet('crimson-fox-agent', '红狐特工', '敏捷、优雅的成年红狐特工。', crimsonFoxAgent, {
    smoothFrameInterpolation: true,
  }),
  builtInPet('nocturne-catgirl', '暗夜猫娘', '俏皮、敏捷的成年夜行猫娘。', nocturneCatgirl, {
    smoothFrameInterpolation: true,
  }),
  builtInPet('urban-witch', '都市魔女', '知性、优雅的成年都市魔女。', urbanWitch, {
    smoothFrameInterpolation: true,
  }),
  builtInPet('azure-muse', '蓝霜缪斯', '温柔、知性的成年银蓝发贝雷帽女性。', azureMuse, {
    hdSpritesheet: azureMuseHd,
    aura: { halo: azureMuseHalo, particles: azureMuseParticles },
    smoothFrameInterpolation: true,
  }),
  builtInPet('crimson-reverie', '绯梦姬', '安静、慵懒的成年红发黑缎女性。', crimsonReverie, {
    hdSpritesheet: crimsonReverieHd,
    aura: { halo: crimsonReverieHalo, particles: crimsonReverieParticles },
    smoothFrameInterpolation: true,
  }),
  builtInPet('rose-maid', '蔷薇女仆', '甜美、端庄的成年双马尾女仆。', roseMaid, {
    hdSpritesheet: roseMaidHd,
    aura: { halo: roseMaidHalo, particles: roseMaidParticles },
    smoothFrameInterpolation: true,
  }),
  builtInPet('neon-rose', '霓虹玫影', '轻奢、妩媚的成年粉发白缎女性。', neonRose, {
    hdSpritesheet: neonRoseHd,
    aura: { halo: neonRoseHalo, particles: neonRoseParticles },
    smoothFrameInterpolation: true,
  }),
  builtInPet('blush-lady', '粉绫小姐', '端庄、温柔的成年东方粉裙女性。', blushLady, {
    hdSpritesheet: blushLadyHd,
    aura: { halo: blushLadyHalo, particles: blushLadyParticles },
    smoothFrameInterpolation: true,
  }),
  builtInPet('astral-weaver', '星河织梦', '清冷、梦幻的成年银发星河女性。', astralWeaver, {
    hdSpritesheet: astralWeaverHd,
    aura: { halo: astralWeaverHalo, particles: astralWeaverParticles },
    smoothFrameInterpolation: true,
  }),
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
