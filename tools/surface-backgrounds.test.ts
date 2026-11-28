import { test } from 'vitest';
import assert from 'node:assert/strict';
import { opaqueCardBackgrounds, scanSurfaceBackgrounds } from './check-surface-backgrounds.mjs';

test('卡片审计拒绝旧实底和直接颜色，保留公开角色与状态标记', () => {
  const broken =
    '.card {background: var(--surface-solid)} .list-row:hover {background-color: #222;}';
  assert.equal(opaqueCardBackgrounds(broken).length, 2);
  assert.equal(
    opaqueCardBackgrounds(
      '.card {background: var(--surface-card)} .card:hover {background: var(--surface-card-hover)} .icon {background: #222}',
    ).length,
    0,
  );
});
test('平台与所有界面贡献不重新引入卡片实底', async () => {
  assert.deepEqual((await scanSurfaceBackgrounds()).findings, []);
});
