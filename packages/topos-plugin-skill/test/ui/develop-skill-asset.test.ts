import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { PLUGIN_DEV_SKILL } from '@/ui/DevelopPluginAction.js';

it('开发入口引用的技能由同一插件随包分发', async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const body = await readFile(
    path.resolve(here, '../../assets/skills', PLUGIN_DEV_SKILL, 'SKILL.md'),
    'utf8',
  );
  expect(body).toContain(`name: ${PLUGIN_DEV_SKILL}`);
  expect(body).toMatch(/\ndescription: \S/);
});
