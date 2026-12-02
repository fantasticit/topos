import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  opaqueCardBackgrounds,
  scanSurfaceBackgrounds,
  unmanagedSurfaceBorders,
} from './check-surface-backgrounds.mjs';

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

test('控件和卡片拒绝自定义 tint 与背景模糊，浮层和媒体内容除外', () => {
  for (const css of [
    '.input {background: hsl(var(--muted) / .5)}',
    '.card {background: var(--custom-fill)}',
    '.markedItem:hover {background: var(--custom-fill)}',
    'main {--surface-card: var(--card)}',
    '.segmented {backdrop-filter: blur(8px)}',
    '.composer::before {-webkit-backdrop-filter: var(--custom-filter)}',
  ]) {
    assert.equal(opaqueCardBackgrounds(css).length, 1);
  }
  assert.equal(
    opaqueCardBackgrounds(
      '.dialog {background: var(--surface-overlay); backdrop-filter: none} .thumbnail {background: var(--preview-fill)} .input {background: var(--surface-control)} .row:hover {background: var(--surface-row-hover)}',
    ).length,
    0,
  );
});

test('边框拒绝文字通道和 currentColor，接受分隔与边框角色', () => {
  assert.equal(
    unmanagedSurfaceBorders(
      '.query {border-bottom: 1px solid currentColor} .field {border-color: hsl(var(--foreground))}',
    ).length,
    2,
  );
  assert.equal(
    unmanagedSurfaceBorders(
      '.query {border-bottom: 1px solid var(--surface-divider)} .field {border-color: var(--surface-border)}',
    ).length,
    0,
  );
});
