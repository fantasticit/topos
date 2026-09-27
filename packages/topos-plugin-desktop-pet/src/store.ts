import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { expectDecodableWebp, expectWebm, expectWebpSize } from './pet-media-validation.js';

export const PET_SPRITE_VERSION = 2;
export const PET_ATLAS_COLUMNS = 8;
export const PET_ATLAS_ROWS = 11;
export const PET_CELL_WIDTH = 192;
export const PET_CELL_HEIGHT = 208;
export const PET_ATLAS_WIDTH = PET_ATLAS_COLUMNS * PET_CELL_WIDTH;
export const PET_ATLAS_HEIGHT = PET_ATLAS_ROWS * PET_CELL_HEIGHT;
export const PET_MAX_TEXTURE_SIZE = 16_384;

export const TOPOS_PET_ACTION_IDS = [
  'idle',
  'run-right',
  'run-left',
  'wave',
  'jump',
  'failed',
  'waiting',
  'working',
  'review',
] as const;

const PET_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OWNER_ONLY = 0o600;

export interface StoredPetMotionAction {
  readonly id: (typeof TOPOS_PET_ACTION_IDS)[number];
  readonly row: number;
  readonly strip: string;
  readonly keyFrameCount: number;
  readonly textureFrameCount: number;
  readonly textureColumns?: number | undefined;
  readonly loopFrameCount: number;
  readonly onceFrameCount: number;
  readonly fps: number;
  readonly interpolate: boolean;
  readonly blockedBlendFrames: readonly number[];
}

export interface StoredPetWebglMotion {
  readonly schemaVersion: 1;
  readonly renderer: 'topos-webgl-v1';
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly pixelRatio: number;
  readonly actions: readonly StoredPetMotionAction[];
}

export interface StoredPetVideoAction {
  readonly id: (typeof TOPOS_PET_ACTION_IDS)[number];
  readonly row: number;
  readonly src: string;
  readonly poster: string;
}

export interface StoredPetVideoMotion {
  readonly schemaVersion: 1;
  readonly renderer: 'topos-video-v1';
  readonly actions: readonly StoredPetVideoAction[];
}

export type StoredPetMotion = StoredPetWebglMotion | StoredPetVideoMotion;

function motionTextureSize(
  action: Pick<StoredPetMotionAction, 'textureColumns' | 'textureFrameCount'>,
  pixelRatio: number,
): { readonly width: number; readonly height: number } {
  const columns = action.textureColumns ?? action.textureFrameCount;
  return {
    width: columns * PET_CELL_WIDTH * pixelRatio,
    height: Math.ceil(action.textureFrameCount / columns) * PET_CELL_HEIGHT * pixelRatio,
  };
}

export interface StoredDesktopPet {
  readonly schemaVersion: 1 | 2;
  readonly spriteVersionNumber: 2;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly origin: 'user';
  readonly columns: 8;
  readonly rows: 11;
  readonly cellWidth: 192;
  readonly cellHeight: 208;
  readonly spritesheet: string;
  readonly motion?: StoredPetMotion;
}

export interface PetPackageInput {
  readonly manifest: unknown;
  readonly spritesheet: Uint8Array;
  readonly motion?: unknown;
  readonly strips?: Readonly<Record<string, Uint8Array>>;
  readonly media?: Readonly<Record<string, Uint8Array>>;
}

export function petsRoot(home: string): string {
  return path.join(home, 'desktop', 'pets');
}

export function petManifestProblem(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return 'pet.json 必须是对象。';
  }
  const row = value as Record<string, unknown>;
  if (row.schemaVersion !== 1 && row.schemaVersion !== 2) {
    return 'schemaVersion 必须为 1 或 2。';
  }
  if (row.schemaVersion === 1 && row.spriteVersionNumber !== PET_SPRITE_VERSION) {
    return 'spriteVersionNumber 必须为 2。';
  }
  if (row.schemaVersion === 2 && row.motion !== 'motion.json') {
    return 'Topos 原生包的 motion 必须指向 motion.json。';
  }
  if (typeof row.id !== 'string' || !PET_ID.test(row.id)) {
    return 'id 只能使用小写字母、数字和连字符。';
  }
  if (typeof row.name !== 'string' || row.name.trim() === '') {
    return 'name 不能为空。';
  }
  if (typeof row.description !== 'string' || row.description.trim() === '') {
    return 'description 不能为空。';
  }
  if (row.spritesheet !== 'spritesheet.webp') {
    return 'spritesheet 必须指向 spritesheet.webp。';
  }
  if (row.columns !== PET_ATLAS_COLUMNS || row.rows !== PET_ATLAS_ROWS) {
    return '预览图集必须为 8 列 × 11 行。';
  }
  if (row.cellWidth !== PET_CELL_WIDTH || row.cellHeight !== PET_CELL_HEIGHT) {
    return '预览图集每格必须为 192×208。';
  }
  return undefined;
}

function positiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) > 0;
}

function validTextureColumns(value: unknown, textureFrameCount: unknown): boolean {
  return (
    value === undefined || (positiveInteger(value) && Number(value) <= Number(textureFrameCount))
  );
}

function motionActionProblem(value: unknown, rowIndex: number): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return `动作 ${String(rowIndex)} 必须是对象。`;
  }
  const action = value as Record<string, unknown>;
  if (action.id !== TOPOS_PET_ACTION_IDS[rowIndex] || action.row !== rowIndex) {
    return `动作 ${String(rowIndex)} 必须是 ${TOPOS_PET_ACTION_IDS[rowIndex]}。`;
  }
  if (action.strip !== `motion/row-${String(rowIndex)}.webp`) {
    return `动作 ${String(rowIndex)} 的 strip 路径无效。`;
  }
  for (const field of ['keyFrameCount', 'textureFrameCount', 'loopFrameCount', 'onceFrameCount']) {
    if (!positiveInteger(action[field])) {
      return `动作 ${String(rowIndex)} 的 ${field} 必须是正整数。`;
    }
  }
  if (Number(action.keyFrameCount) > PET_ATLAS_COLUMNS) {
    return `动作 ${String(rowIndex)} 的 keyFrameCount 不能超过降级图集的 8 列。`;
  }
  if (
    Number(action.keyFrameCount) > Number(action.textureFrameCount) ||
    Number(action.loopFrameCount) > Number(action.textureFrameCount) ||
    Number(action.onceFrameCount) > Number(action.textureFrameCount)
  ) {
    return `动作 ${String(rowIndex)} 的播放帧数不能超过纹理帧数。`;
  }
  if (!validTextureColumns(action.textureColumns, action.textureFrameCount)) {
    return `动作 ${String(rowIndex)} 的 textureColumns 必须是不超过纹理帧数的正整数。`;
  }
  if (typeof action.fps !== 'number' || action.fps < 8 || action.fps > 30) {
    return `动作 ${String(rowIndex)} 必须使用 8–30 FPS。`;
  }
  if (typeof action.interpolate !== 'boolean') {
    return `动作 ${String(rowIndex)} 的 interpolate 必须是布尔值。`;
  }
  if (
    !Array.isArray(action.blockedBlendFrames) ||
    action.blockedBlendFrames.some(
      (frame) =>
        !Number.isInteger(frame) ||
        Number(frame) < 0 ||
        Number(frame) >= Number(action.textureFrameCount) - 1,
    )
  ) {
    return `动作 ${String(rowIndex)} 的 blockedBlendFrames 无效。`;
  }
  return undefined;
}

function videoMotionActionProblem(value: unknown, rowIndex: number): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return `动作 ${String(rowIndex)} 必须是对象。`;
  }
  const action = value as Record<string, unknown>;
  if (action.id !== TOPOS_PET_ACTION_IDS[rowIndex] || action.row !== rowIndex) {
    return `动作 ${String(rowIndex)} 必须是 ${TOPOS_PET_ACTION_IDS[rowIndex]}。`;
  }
  if (action.src !== `motion/row-${String(rowIndex)}.webm`) {
    return `动作 ${String(rowIndex)} 必须使用独立 WebM 文件。`;
  }
  if (action.poster !== `motion/poster-${String(rowIndex)}.webp`) {
    return `动作 ${String(rowIndex)} 的 poster 路径无效。`;
  }
  return undefined;
}

function videoMotionManifestProblem(row: Record<string, unknown>): string | undefined {
  if (!Array.isArray(row.actions) || row.actions.length !== TOPOS_PET_ACTION_IDS.length) {
    return 'motion.json 必须包含 9 个标准动作。';
  }
  for (let index = 0; index < row.actions.length; index += 1) {
    const problem = videoMotionActionProblem(row.actions[index], index);
    if (problem !== undefined) {
      return problem;
    }
  }
  return undefined;
}

export function motionManifestProblem(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return 'motion.json 必须是对象。';
  }
  const row = value as Record<string, unknown>;
  if (row.schemaVersion !== 1) {
    return 'motion.json 的 schemaVersion 必须为 1。';
  }
  if (row.renderer === 'topos-video-v1') {
    return videoMotionManifestProblem(row);
  }
  if (row.renderer !== 'topos-webgl-v1') {
    return 'motion.json 必须使用 topos-video-v1 或 topos-webgl-v1。';
  }
  if (row.cellWidth !== PET_CELL_WIDTH || row.cellHeight !== PET_CELL_HEIGHT) {
    return '动作逻辑格必须为 192×208。';
  }
  if (!positiveInteger(row.pixelRatio) || row.pixelRatio > 4) {
    return 'pixelRatio 必须是 1–4 的整数。';
  }
  if (!Array.isArray(row.actions) || row.actions.length !== TOPOS_PET_ACTION_IDS.length) {
    return 'motion.json 必须包含 9 个标准动作。';
  }
  for (let index = 0; index < row.actions.length; index += 1) {
    const problem = motionActionProblem(row.actions[index], index);
    if (problem !== undefined) {
      return problem;
    }
    const action = row.actions[index] as StoredPetMotionAction;
    const size = motionTextureSize(action, Number(row.pixelRatio));
    if (size.width > PET_MAX_TEXTURE_SIZE || size.height > PET_MAX_TEXTURE_SIZE) {
      return `动作 ${String(index)} 的纹理尺寸超过 ${String(PET_MAX_TEXTURE_SIZE)} 像素。`;
    }
  }
  return undefined;
}

function manifestOf(value: unknown, id?: string): Omit<StoredDesktopPet, 'spritesheet' | 'motion'> {
  const problem = petManifestProblem(value);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  const row = value as Record<string, unknown>;
  return {
    schemaVersion: row.schemaVersion as 1 | 2,
    spriteVersionNumber: 2,
    id: id ?? (row.id as string),
    name: (row.name as string).trim(),
    description: (row.description as string).trim(),
    origin: 'user',
    columns: 8,
    rows: 11,
    cellWidth: 192,
    cellHeight: 208,
  };
}

function webglMotionOf(
  value: unknown,
  strips: Readonly<Record<string, Uint8Array>>,
): StoredPetWebglMotion {
  const problem = motionManifestProblem(value);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  const motion = value as StoredPetWebglMotion;
  return {
    ...motion,
    actions: motion.actions.map((action) => {
      const bytes = strips[action.strip];
      if (bytes === undefined || bytes.byteLength === 0) {
        throw new Error(`动作条带 ${action.strip} 不存在或为空。`);
      }
      const size = motionTextureSize(action, motion.pixelRatio);
      expectWebpSize(bytes, size.width, size.height, `动作条带 ${action.strip}`);
      return { ...action, strip: dataUrlOf(bytes) };
    }),
  };
}

function videoMotionOf(
  value: unknown,
  media: Readonly<Record<string, Uint8Array>>,
): StoredPetVideoMotion {
  const problem = motionManifestProblem(value);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  const motion = value as StoredPetVideoMotion;
  return {
    ...motion,
    actions: motion.actions.map((action) => {
      const video = media[action.src];
      const poster = media[action.poster];
      if (video === undefined || poster === undefined) {
        throw new Error(`动作 ${action.id} 的视频或 poster 不存在。`);
      }
      expectWebm(video, action.src);
      expectWebpSize(poster, PET_CELL_WIDTH, PET_CELL_HEIGHT, action.poster);
      return {
        ...action,
        src: `data:video/webm;base64,${Buffer.from(video).toString('base64')}`,
        poster: dataUrlOf(poster),
      };
    }),
  };
}

function motionOf(value: unknown, files: Readonly<Record<string, Uint8Array>>): StoredPetMotion {
  return (value as Record<string, unknown>)?.renderer === 'topos-video-v1'
    ? videoMotionOf(value, files)
    : webglMotionOf(value, files);
}

function writeNativeMotion(
  dir: string,
  value: unknown,
  strips: Readonly<Record<string, Uint8Array>>,
): StoredPetMotion {
  const motion = motionOf(value, strips);
  const source = value as StoredPetMotion;
  fs.mkdirSync(path.join(dir, 'motion'), { recursive: true });
  const paths =
    source.renderer === 'topos-video-v1'
      ? source.actions.flatMap((action) => [action.src, action.poster])
      : source.actions.map((action) => action.strip);
  for (const relative of paths) {
    const bytes = strips[relative];
    if (bytes === undefined) {
      throw new Error(`动作媒体 ${relative} 不存在。`);
    }
    fs.writeFileSync(path.join(dir, relative), bytes, { mode: OWNER_ONLY });
  }
  fs.writeFileSync(path.join(dir, 'motion.json'), `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
    mode: OWNER_ONLY,
  });
  return motion;
}

export async function installUserPet(
  home: string,
  input: PetPackageInput,
): Promise<StoredDesktopPet> {
  const manifest = manifestOf(input.manifest);
  expectWebpSize(input.spritesheet, PET_ATLAS_WIDTH, PET_ATLAS_HEIGHT, 'spritesheet.webp');
  await expectDecodableWebp(
    input.spritesheet,
    PET_ATLAS_WIDTH,
    PET_ATLAS_HEIGHT,
    'spritesheet.webp',
  );
  const files = input.media ?? input.strips ?? {};
  const motion = manifest.schemaVersion === 2 ? motionOf(input.motion, files) : undefined;
  if (manifest.schemaVersion === 2) {
    const source = input.motion as StoredPetMotion;
    if (source.renderer === 'topos-webgl-v1') {
      for (const action of source.actions) {
        const bytes = files[action.strip];
        if (bytes === undefined) {
          throw new Error(`动作条带 ${action.strip} 不存在。`);
        }
        const size = motionTextureSize(action, source.pixelRatio);
        await expectDecodableWebp(bytes, size.width, size.height, `动作条带 ${action.strip}`);
      }
    } else {
      for (const action of source.actions) {
        const poster = files[action.poster];
        if (poster === undefined) {
          throw new Error(`动作 poster ${action.poster} 不存在。`);
        }
        await expectDecodableWebp(poster, PET_CELL_WIDTH, PET_CELL_HEIGHT, action.poster);
      }
    }
  }
  const root = petsRoot(home);
  fs.mkdirSync(root, { recursive: true });
  const dir = path.join(root, manifest.id);
  const staging = fs.mkdtempSync(path.join(root, `.${manifest.id}-install-`));
  const backup = path.join(root, `.${manifest.id}-backup-${crypto.randomUUID()}`);
  const body = {
    ...manifest,
    spritesheet: 'spritesheet.webp',
    ...(manifest.schemaVersion === 2 ? { motion: 'motion.json' } : {}),
  };
  let movedOld = false;
  try {
    fs.writeFileSync(path.join(staging, 'spritesheet.webp'), input.spritesheet, {
      mode: OWNER_ONLY,
    });
    if (manifest.schemaVersion === 2) {
      writeNativeMotion(staging, input.motion, files);
    }
    fs.writeFileSync(path.join(staging, 'pet.json'), `${JSON.stringify(body, null, 2)}\n`, {
      encoding: 'utf8',
      mode: OWNER_ONLY,
    });
    if (fs.existsSync(dir)) {
      fs.renameSync(dir, backup);
      movedOld = true;
    }
    fs.renameSync(staging, dir);
    if (movedOld) {
      fs.rmSync(backup, { recursive: true, force: true });
    }
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (movedOld && !fs.existsSync(dir) && fs.existsSync(backup)) {
      fs.renameSync(backup, dir);
    }
    throw error;
  }
  return {
    ...manifest,
    spritesheet: dataUrlOf(input.spritesheet),
    ...(motion === undefined ? {} : { motion }),
  };
}

function readMotion(dir: string): StoredPetMotion {
  const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'motion.json'), 'utf8')) as unknown;
  const problem = motionManifestProblem(parsed);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  const source = parsed as StoredPetMotion;
  const paths =
    source.renderer === 'topos-video-v1'
      ? source.actions.flatMap((action) => [action.src, action.poster])
      : source.actions.map((action) => action.strip);
  const files = Object.fromEntries(
    paths.map((relative) => [relative, fs.readFileSync(path.join(dir, relative))]),
  );
  return motionOf(parsed, files);
}

export function readUserPet(home: string, id: string): StoredDesktopPet | undefined {
  if (!PET_ID.test(id)) {
    return undefined;
  }
  const dir = path.join(petsRoot(home), id);
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'pet.json'), 'utf8')) as unknown;
    const manifest = manifestOf(
      typeof parsed === 'object' && parsed !== null ? { ...(parsed as object), id } : parsed,
      id,
    );
    const bytes = fs.readFileSync(path.join(dir, 'spritesheet.webp'));
    expectWebpSize(bytes, PET_ATLAS_WIDTH, PET_ATLAS_HEIGHT, 'spritesheet.webp');
    const motion = manifest.schemaVersion === 2 ? readMotion(dir) : undefined;
    return {
      ...manifest,
      spritesheet: dataUrlOf(bytes),
      ...(motion === undefined ? {} : { motion }),
    };
  } catch {
    return undefined;
  }
}

export function readUserPets(home: string): readonly StoredDesktopPet[] {
  try {
    return fs.readdirSync(petsRoot(home)).flatMap((id) => {
      const pet = readUserPet(home, id);
      return pet === undefined ? [] : [pet];
    });
  } catch {
    return [];
  }
}

function dataUrlOf(bytes: Uint8Array): string {
  return `data:image/webp;base64,${Buffer.from(bytes).toString('base64')}`;
}
