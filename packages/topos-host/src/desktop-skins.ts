import fs from 'node:fs';
import path from 'node:path';

import { DESKTOP_CONFIG_DIRNAME } from './desktop-config.js';

const OWNER_ONLY = 0o600;
const THEME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX = /^#[0-9A-F]{6}$/i;

export interface StoredSkinColors {
  readonly accent: string;
  readonly secondary: string;
  readonly surface: string;
  readonly text: string;
}

export interface StoredSkin {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly origin: 'user';
  readonly appearance: 'light' | 'dark';
  readonly hero: string | null;
  readonly colors: StoredSkinColors;
}

export function themesRoot(home: string): string {
  return path.join(home, DESKTOP_CONFIG_DIRNAME, 'themes');
}

export function writeUserSkin(home: string, skin: StoredSkin): void {
  const manifest = validateStoredSkin(skin);
  const dir = path.join(themesRoot(home), manifest.id);
  fs.mkdirSync(dir, { recursive: true });
  const heroName = writeHero(dir, manifest.hero);
  const body = {
    schemaVersion: 1,
    id: manifest.id,
    name: manifest.name,
    origin: 'user',
    appearance: manifest.appearance,
    hero: heroName,
    colors: manifest.colors,
  };
  const file = path.join(dir, 'theme.json');
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, {
    encoding: 'utf8',
    mode: OWNER_ONLY,
  });
  fs.chmodSync(file, OWNER_ONLY);
}

export function readUserSkins(home: string): readonly StoredSkin[] {
  const root = themesRoot(home);
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const loaded = readUserSkin(home, name);
    return loaded === undefined ? [] : [loaded];
  });
}

export function readUserSkin(home: string, id: string): StoredSkin | undefined {
  if (!THEME_ID.test(id)) {
    return undefined;
  }
  const dir = path.join(themesRoot(home), id);
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(dir, 'theme.json'), 'utf8');
  } catch {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    const manifest = validateStoredSkin(parsed);
    return { ...manifest, hero: readHero(dir, manifest.hero) };
  } catch {
    return undefined;
  }
}

export function removeUserSkin(home: string, id: string): void {
  if (!THEME_ID.test(id)) {
    return;
  }
  fs.rmSync(path.join(themesRoot(home), id), { recursive: true, force: true });
}

function writeHero(dir: string, hero: string | null): string | null {
  if (hero === null || hero === '') {
    return null;
  }
  const ext = extOfDataUrl(hero);
  const bytes = decodeDataUrl(hero);
  const name = `hero${ext}`;
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes, { mode: OWNER_ONLY });
  fs.chmodSync(file, OWNER_ONLY);
  return name;
}

function readHero(dir: string, relative: string | null): string | null {
  if (relative === null || relative === '') {
    return null;
  }
  if (relative.startsWith('data:')) {
    return relative;
  }
  if (relative.includes('..') || path.isAbsolute(relative)) {
    return null;
  }
  try {
    const bytes = fs.readFileSync(path.join(dir, relative));
    return encodeDataUrl(bytes, path.extname(relative));
  } catch {
    return null;
  }
}

function validateStoredSkin(value: unknown): StoredSkin {
  if (value === null || typeof value !== 'object') {
    throw new Error('skin must be an object');
  }
  const input = value as Record<string, unknown>;
  if (input.schemaVersion !== 1 || typeof input.id !== 'string' || !THEME_ID.test(input.id)) {
    throw new Error('invalid skin id');
  }
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    throw new Error('invalid skin name');
  }
  if (input.appearance !== 'light' && input.appearance !== 'dark') {
    throw new Error('invalid skin appearance');
  }
  const colors = input.colors;
  if (colors === null || typeof colors !== 'object') {
    throw new Error('invalid skin colors');
  }
  const palette = colors as Record<string, unknown>;
  const accent = hexOf(palette.accent);
  const secondary = hexOf(palette.secondary);
  const surface = hexOf(palette.surface);
  const text = hexOf(palette.text);
  const hero = typeof input.hero === 'string' ? input.hero : null;
  return {
    schemaVersion: 1,
    id: input.id,
    name: input.name.trim(),
    origin: 'user',
    appearance: input.appearance,
    hero,
    colors: { accent, secondary, surface, text },
  };
}

function hexOf(value: unknown): string {
  if (typeof value !== 'string' || !HEX.test(value)) {
    throw new Error('invalid hex');
  }
  return value.toUpperCase();
}

function extOfDataUrl(url: string): string {
  if (url.startsWith('data:image/jpeg') || url.startsWith('data:image/jpg')) {
    return '.jpg';
  }
  if (url.startsWith('data:image/webp')) {
    return '.webp';
  }
  return '.png';
}

function decodeDataUrl(url: string): Buffer {
  const comma = url.indexOf(',');
  return Buffer.from(comma === -1 ? url : url.slice(comma + 1), 'base64');
}

function encodeDataUrl(bytes: Buffer, ext: string): string {
  let mime = 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') {
    mime = 'image/jpeg';
  } else if (ext === '.webp') {
    mime = 'image/webp';
  }
  return `data:${mime};base64,${bytes.toString('base64')}`;
}
