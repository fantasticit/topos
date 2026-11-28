import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

it('随仓对话界面仅保留已裁定入口，上下文与私有面板仍保留清单', () => {
  const packages = path.resolve(import.meta.dirname, '../../..');
  const surfaces = readdirSync(packages).flatMap((dir) => {
    const manifest = JSON.parse(readFileSync(path.join(packages, dir, 'package.json'), 'utf8'));
    return (manifest.toposPlugin?.declares?.surfaces ?? []) as {
      id: string;
      slot: string;
      conversationMenu?: string;
    }[];
  });
  expect(
    surfaces
      .filter((one) => one.slot === 'conversation-overlay' && one.conversationMenu !== undefined)
      .map((one) => one.id),
  ).toEqual(['trajectory']);
});
