#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { assemble } from './assemble-pet-motion-strip.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PETS = [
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
];
const ROW_COUNTS = [6, 8, 8, 4, 5, 8, 6, 6, 6];
const CELL_WIDTH = 384;
const CELL_HEIGHT = 416;
const COLUMNS = 4;

function petAsset(...segments) {
  return path.join(ROOT, 'packages/topos-app/src/assets/pets', ...segments);
}

function highDensitySource(id) {
  return path.join(
    ROOT,
    'openspec/changes/topos-desktop-pet-video-engine/assets/high-density-runs',
    id,
    'decoded/run-right.png',
  );
}

async function atlasFrames(id, row, count) {
  const highDefinition = petAsset('hd', `${id}.webp`);
  const atlas = fs.existsSync(highDefinition) ? highDefinition : petAsset(`${id}.webp`);
  const metadata = await sharp(atlas).metadata();
  if (metadata.width === undefined || metadata.height === undefined) {
    throw new Error(`无法读取内置桌宠图集：${id}`);
  }
  const sourceCellWidth = Math.floor(metadata.width / 8);
  const sourceCellHeight = Math.floor(metadata.height / 11);
  return Promise.all(
    Array.from({ length: count }, (_value, frame) =>
      sharp(atlas)
        .extract({
          left: frame * sourceCellWidth,
          top: row * sourceCellHeight,
          width: sourceCellWidth,
          height: sourceCellHeight,
        })
        .resize(CELL_WIDTH, CELL_HEIGHT, {
          fit: 'fill',
          kernel: sharp.kernel.lanczos3,
        })
        .png()
        .toBuffer(),
    ),
  );
}

async function writeAtlasRow(id, row, count, output) {
  const frames = await atlasFrames(id, row, count);
  const rows = Math.ceil(count / COLUMNS);
  await sharp({
    create: {
      width: COLUMNS * CELL_WIDTH,
      height: rows * CELL_HEIGHT,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(
      frames.map((input, frame) => ({
        input,
        left: (frame % COLUMNS) * CELL_WIDTH,
        top: Math.floor(frame / COLUMNS) * CELL_HEIGHT,
      })),
    )
    .webp({ quality: 94, alphaQuality: 100, effort: 6 })
    .toFile(output);
}

async function buildPet(id) {
  const directory = petAsset('motion', id);
  fs.mkdirSync(directory, { recursive: true });
  if (
    Array.from({ length: ROW_COUNTS.length }, (_value, row) =>
      path.join(directory, `row-${String(row)}.webp`),
    ).every((file) => fs.existsSync(file))
  ) {
    return;
  }
  const source = highDensitySource(id);
  if (!fs.existsSync(source)) {
    throw new Error(`缺少 ${id} 的 12 姿势方向步态源：${source}`);
  }
  await assemble({
    input: source,
    output: path.join(directory, 'row-1.webp'),
    mirrorOutput: path.join(directory, 'row-2.webp'),
    qaDirectory: path.join(path.dirname(source), '..', 'qa'),
  });
  for (const [row, count] of ROW_COUNTS.entries()) {
    if (row === 1 || row === 2) {
      continue;
    }
    await writeAtlasRow(id, row, count, path.join(directory, `row-${String(row)}.webp`));
  }
}

for (const id of PETS) {
  await buildPet(id);
}

console.log(`已生成 ${String(PETS.length)} 只桌宠的九类独立动作纹理。`);
