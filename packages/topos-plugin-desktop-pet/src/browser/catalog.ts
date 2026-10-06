import {
  DESKTOP_PET_ACTION_IDS,
  desktopPetMotionProfileOf,
  type DesktopPetMotionProfile,
} from './motion.js';
import { DESKTOP_PET_CELL_WIDTH } from './scale.js';
import { petVideoProfileOf, type DesktopPetVideoProfile } from './video.js';

declare global {
  interface ImportMeta {
    glob(
      pattern: string | readonly string[],
      options: { readonly eager: true; readonly import: 'default'; readonly query?: '?url' },
    ): Record<string, unknown>;
  }
}

const PET_ASSETS = import.meta.glob('../../assets/pets/**/*.webp', {
  eager: true,
  import: 'default',
  query: '?url',
}) as Readonly<Record<string, string>>;

/*
 * 视频片段宠物（`tools/pet-video/build.mjs` 产出）：assets/pets/video/<目录>/{pet.json, clips/*}。
 * 按 pet.json 里的 id 挂到同 id 的内置宠物上：有视频档案的宠物走视频引擎，没有的继续用图集。
 */
/* demo-* 是开发机上验证管线的本地素材（gitignore），排除在外，免得随构建产物分发。 */
const VIDEO_MANIFESTS = import.meta.glob(
  ['../../assets/pets/video/*/pet.json', '!../../assets/pets/video/demo-*/**'],
  {
    eager: true,
    import: 'default',
  },
) as Readonly<Record<string, unknown>>;

const VIDEO_FILES = import.meta.glob(
  ['../../assets/pets/video/*/clips/*.{webm,mov,png}', '!../../assets/pets/video/demo-*/**'],
  { eager: true, import: 'default', query: '?url' },
) as Readonly<Record<string, string>>;

function videoProfiles(): ReadonlyMap<string, DesktopPetVideoProfile> {
  const profiles = new Map<string, DesktopPetVideoProfile>();
  for (const [file, manifest] of Object.entries(VIDEO_MANIFESTS)) {
    const dir = file.slice(0, -'pet.json'.length);
    const profile = petVideoProfileOf(
      manifest,
      (clip, ext) => VIDEO_FILES[`${dir}clips/${clip}.${ext}`],
    );
    const id = (manifest as { readonly id?: unknown }).id;
    if (profile !== undefined && typeof id === 'string') {
      profiles.set(id, profile);
    }
  }
  return profiles;
}

const VIDEO_PROFILES = videoProfiles();

const KEY_FRAME_COUNTS = [6, 8, 8, 4, 5, 8, 6, 6, 6] as const;
const TEXTURE_FRAME_COUNTS = [54, 72, 72, 36, 45, 72, 54, 54, 54] as const;

interface BuiltInPetDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

const BUILT_IN_PET_DEFINITIONS: readonly BuiltInPetDefinition[] = [
  { id: 'mai-senpai', name: '麻衣学姐', description: '冷静温柔、会陪伴任务节奏的高清桌宠。' },
  { id: 'obsidian-bunny', name: '黑曜兔姬', description: '冷艳、从容的成年黑曜舞台兔姬。' },
  { id: 'cyber-succubus', name: '赛博魅魔', description: '神秘、自信的成年未来系魅魔。' },
  { id: 'crimson-fox-agent', name: '红狐特工', description: '敏捷、优雅的成年红狐特工。' },
  { id: 'nocturne-catgirl', name: '暗夜猫娘', description: '俏皮、敏捷的成年夜行猫娘。' },
  { id: 'urban-witch', name: '都市魔女', description: '知性、优雅的成年都市魔女。' },
  { id: 'azure-muse', name: '蓝霜缪斯', description: '温柔、知性的成年银蓝发女性。' },
  { id: 'crimson-reverie', name: '绯梦姬', description: '安静、慵懒的成年红发黑缎女性。' },
  { id: 'rose-maid', name: '蔷薇女仆', description: '甜美、端庄的成年双马尾女仆。' },
  { id: 'neon-rose', name: '霓虹玫影', description: '轻奢、妩媚的成年粉发白缎女性。' },
  { id: 'blush-lady', name: '粉绫小姐', description: '端庄、温柔的成年东方粉裙女性。' },
  { id: 'astral-weaver', name: '星河织梦', description: '清冷、梦幻的成年银发星河女性。' },
  { id: 'obsidian-secretary', name: '黑曜石秘书', description: '冷静严谨的成年行政秘书。' },
  { id: 'midnight-diva', name: '午夜歌姬', description: '华丽自信的成年午夜舞台歌姬。' },
  { id: 'neon-agent', name: '霓虹特工', description: '利落敏锐的成年未来都市特工。' },
  { id: 'crimson-hostess', name: '红狐老板娘', description: '热情从容的成年红狐酒馆老板娘。' },
  { id: 'rain-detective', name: '雨夜侦探', description: '沉着神秘的成年雨夜侦探。' },
  { id: 'starship-medic', name: '星舰医官', description: '温柔可靠的成年星舰医官。' },
  { id: 'demon-manager', name: '契约主管', description: '强势干练的成年恶魔系主管。' },
  { id: 'lazy-landlady', name: '慵懒房东', description: '优雅松弛的成年都市房东。' },
] as const;

function petAsset(suffix: string): string {
  const asset = Object.entries(PET_ASSETS).find(([key]) => key.endsWith(`/pets/${suffix}`))?.[1];
  if (asset === undefined) {
    throw new Error(`桌面宠物插件缺少内置资产：${suffix}`);
  }
  return asset;
}

function optionalPetAsset(suffix: string): string | undefined {
  return Object.entries(PET_ASSETS).find(([key]) => key.endsWith(`/pets/${suffix}`))?.[1];
}

function builtInMotion(id: string, pixelRatio: number): DesktopPetMotionProfile {
  return {
    renderer: 'topos-webgl',
    cellWidth: DESKTOP_PET_CELL_WIDTH,
    cellHeight: 208,
    pixelRatio,
    actions: DESKTOP_PET_ACTION_IDS.map((actionId, row) => ({
      id: actionId,
      row,
      strip: petAsset(`smooth/${id}/row-${String(row)}.webp`),
      keyFrameCount: KEY_FRAME_COUNTS[row] ?? 1,
      textureFrameCount: TEXTURE_FRAME_COUNTS[row] ?? 24,
      textureColumns: 12,
      loopFrameCount: TEXTURE_FRAME_COUNTS[row] ?? 24,
      onceFrameCount: TEXTURE_FRAME_COUNTS[row] ?? 24,
      fps: 24,
      interpolate: false,
      blockedBlendFrames: [],
    })),
  };
}

export interface DesktopPetAura {
  readonly halo: string;
  readonly particles: string;
}

export interface AnimatedDesktopPet {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly origin: 'builtin' | 'user';
  readonly columns: 8;
  readonly rows: 11;
  readonly cellWidth: typeof DESKTOP_PET_CELL_WIDTH;
  readonly cellHeight: 208;
  readonly spritesheet: string;
  readonly hdSpritesheet?: string | undefined;
  readonly aura?: DesktopPetAura | undefined;
  readonly motion: DesktopPetMotionProfile;
  /** 视频片段档案：存在时以它为准，走视频引擎。 */
  readonly video?: DesktopPetVideoProfile | undefined;
}

export interface InstalledDesktopPet extends AnimatedDesktopPet {
  readonly origin: 'user';
}

export type DesktopPetChoice = AnimatedDesktopPet;

function hasPetVersionField(value: unknown, seen: Set<object> = new Set()): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (
    !Array.isArray(value) &&
    (Object.hasOwn(value, 'version') ||
      Object.hasOwn(value, 'schemaVersion') ||
      Object.hasOwn(value, 'spriteVersionNumber'))
  ) {
    return true;
  }
  return Object.values(value).some((one) => hasPetVersionField(one, seen));
}

function isDesktopPetAura(value: unknown): value is DesktopPetAura {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const aura = value as Record<string, unknown>;
  return typeof aura.halo === 'string' && typeof aura.particles === 'string';
}

export function desktopPetChoiceOf(value: unknown): DesktopPetChoice | undefined {
  if (typeof value !== 'object' || value === null || hasPetVersionField(value)) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const motion = desktopPetMotionProfileOf(row.motion);
  const valid =
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.description === 'string' &&
    (row.origin === 'builtin' || row.origin === 'user') &&
    typeof row.spritesheet === 'string' &&
    (row.hdSpritesheet === undefined || typeof row.hdSpritesheet === 'string') &&
    (row.aura === undefined || isDesktopPetAura(row.aura)) &&
    motion !== undefined &&
    row.columns === 8 &&
    row.rows === 11 &&
    row.cellWidth === DESKTOP_PET_CELL_WIDTH &&
    row.cellHeight === 208;
  return valid ? (value as DesktopPetChoice) : undefined;
}

function builtInPet(definition: BuiltInPetDefinition): AnimatedDesktopPet {
  const hdSpritesheet = optionalPetAsset(`hd/${definition.id}.webp`);
  const halo = optionalPetAsset(`aura/${definition.id}-halo.webp`);
  const particles = optionalPetAsset(`aura/${definition.id}-particles.webp`);
  return {
    ...definition,
    origin: 'builtin',
    columns: 8,
    rows: 11,
    cellWidth: DESKTOP_PET_CELL_WIDTH,
    cellHeight: 208,
    spritesheet: petAsset(`${definition.id}.webp`),
    ...(hdSpritesheet === undefined ? {} : { hdSpritesheet }),
    ...(halo === undefined || particles === undefined ? {} : { aura: { halo, particles } }),
    motion: builtInMotion(definition.id, hdSpritesheet === undefined ? 1 : 3),
    ...(VIDEO_PROFILES.has(definition.id) ? { video: VIDEO_PROFILES.get(definition.id) } : {}),
  };
}

export const BUILT_IN_ANIMATED_PETS = BUILT_IN_PET_DEFINITIONS.map(builtInPet);
export const DESKTOP_PETS: readonly DesktopPetChoice[] = BUILT_IN_ANIMATED_PETS;
export const DEFAULT_DESKTOP_PET = BUILT_IN_ANIMATED_PETS[0]!;

export function isInstalledDesktopPet(pet: DesktopPetChoice): pet is AnimatedDesktopPet {
  return pet.motion.renderer === 'topos-webgl';
}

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
