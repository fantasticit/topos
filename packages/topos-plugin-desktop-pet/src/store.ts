import fs from 'node:fs';
import path from 'node:path';

export const PET_SPRITE_VERSION = 2;
export const PET_ATLAS_COLUMNS = 8;
export const PET_ATLAS_ROWS = 11;
export const PET_CELL_WIDTH = 192;
export const PET_CELL_HEIGHT = 208;
export const PET_ATLAS_WIDTH = PET_ATLAS_COLUMNS * PET_CELL_WIDTH;
export const PET_ATLAS_HEIGHT = PET_ATLAS_ROWS * PET_CELL_HEIGHT;

const PET_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OWNER_ONLY = 0o600;

export interface StoredDesktopPet {
  readonly schemaVersion: 1;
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
}

export interface PetPackageInput {
  readonly manifest: unknown;
  readonly spritesheet: Uint8Array;
}

export function petsRoot(home: string): string {
  return path.join(home, 'desktop', 'pets');
}

export function petManifestProblem(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return 'pet.json 必须是对象。';
  }
  const row = value as Record<string, unknown>;
  if (row.schemaVersion !== 1) {
    return 'schemaVersion 必须为 1。';
  }
  if (row.spriteVersionNumber !== PET_SPRITE_VERSION) {
    return 'spriteVersionNumber 必须为 2。';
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
    return '图集必须为 8 列 × 11 行。';
  }
  if (row.cellWidth !== PET_CELL_WIDTH || row.cellHeight !== PET_CELL_HEIGHT) {
    return '每格必须为 192×208。';
  }
  return undefined;
}

function manifestOf(value: unknown, id?: string): Omit<StoredDesktopPet, 'spritesheet'> {
  const problem = petManifestProblem(value);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  const row = value as Record<string, unknown>;
  return {
    schemaVersion: 1,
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

export function installUserPet(home: string, input: PetPackageInput): StoredDesktopPet {
  const manifest = manifestOf(input.manifest);
  if (input.spritesheet.byteLength === 0) {
    throw new Error('spritesheet.webp 不能为空。');
  }
  const dir = path.join(petsRoot(home), manifest.id);
  fs.mkdirSync(dir, { recursive: true });
  const sheet = path.join(dir, 'spritesheet.webp');
  fs.writeFileSync(sheet, input.spritesheet, { mode: OWNER_ONLY });
  const body = { ...manifest, spritesheet: 'spritesheet.webp' };
  const file = path.join(dir, 'pet.json');
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, {
    encoding: 'utf8',
    mode: OWNER_ONLY,
  });
  fs.chmodSync(sheet, OWNER_ONLY);
  fs.chmodSync(file, OWNER_ONLY);
  return { ...manifest, spritesheet: dataUrlOf(input.spritesheet) };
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
    if (bytes.byteLength === 0) {
      return undefined;
    }
    return { ...manifest, spritesheet: dataUrlOf(bytes) };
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
