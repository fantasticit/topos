#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADULT_PETS = [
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
const TILE_WIDTH = 384;
const TILE_HEIGHT = 344;
const LABEL_HEIGHT = 32;
const COLUMNS = 4;

function label(id) {
  return Buffer.from(
    `<svg width="${String(TILE_WIDTH)}" height="${String(LABEL_HEIGHT)}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#15171b"/><text x="16" y="22" fill="#f4f5f7" font-size="16" font-family="Arial, sans-serif">${id}</text></svg>`,
  );
}

const tiles = await Promise.all(
  ADULT_PETS.map(async (id) => {
    const source = path.join(
      ROOT,
      'packages/topos-plugin-desktop-pet/assets/pets/smooth',
      id,
      'row-1.webp',
    );
    const motion = await sharp(source)
      .resize(TILE_WIDTH, TILE_HEIGHT - LABEL_HEIGHT, { fit: 'fill' })
      .png()
      .toBuffer();
    return sharp({
      create: {
        width: TILE_WIDTH,
        height: TILE_HEIGHT,
        channels: 4,
        background: { r: 20, g: 22, b: 26, alpha: 1 },
      },
    })
      .composite([
        { input: motion, left: 0, top: 0 },
        { input: label(id), left: 0, top: TILE_HEIGHT - LABEL_HEIGHT },
      ])
      .png()
      .toBuffer();
  }),
);

const rows = Math.ceil(tiles.length / COLUMNS);
await sharp({
  create: {
    width: COLUMNS * TILE_WIDTH,
    height: rows * TILE_HEIGHT,
    channels: 4,
    background: { r: 20, g: 22, b: 26, alpha: 1 },
  },
})
  .composite(
    tiles.map((input, index) => ({
      input,
      left: (index % COLUMNS) * TILE_WIDTH,
      top: Math.floor(index / COLUMNS) * TILE_HEIGHT,
    })),
  )
  .png()
  .toFile(
    path.join(
      ROOT,
      'openspec/changes/topos-desktop-pet-video-engine/assets/qa-02-adult-proportions.png',
    ),
  );

console.log('已生成十四只成熟系宠物的方向步态比例总览。');
