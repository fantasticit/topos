/**
 * 插件发现：**自带的与用户装的合成一份清单**。
 *
 * 自带的那份是给用户看的样板（`packages/topos-host/plugins/`），装了 Topos 就该在
 * 插件页上看得见——而不是"页面上写着 No data，示例躺在仓库里没人知道"。
 *
 * 三条：
 *
 *  - **自带的默认不启用**：它要调外部端点、要读工作区，开不开由用户点头。
 *  - **同名以用户装的为准**：他自己装了一份，说明他要的是那一份。
 *  - **坏清单不拖垮整张表**：一个装坏了的插件不该让其余插件从页面上消失。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { BUNDLED_PLUGINS_DIR, discoverPlugins } from '@/plugins.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function userPluginsDir(entries: Record<string, unknown>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-plugins-'));
  roots.push(root);
  for (const [name, manifest] of Object.entries(entries)) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
  }
  return root;
}

function manifestOf(id: string, extra: Record<string, unknown> = {}) {
  return {
    name: id,
    version: '1.0.0',
    topos: {
      name: id,
      description: '测试用',
      capabilities: [],
      contributions: ['tools'],
      activation: ['onToolCall'],
      entry: 'index.mjs',
      tools: [
        {
          name: 'demo_x',
          description: '干点什么',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      ...extra,
    },
  };
}

describe('插件发现', () => {
  it('自带的那份也在清单里，且默认不启用', async () => {
    const found = await discoverPlugins(userPluginsDir({}), new Set());

    const vision = found.find((one) => one.id === '@topos/plugin-vision');
    expect(vision).toBeDefined();
    expect(vision?.enabled).toBe(false);
    expect(vision?.root.startsWith(BUNDLED_PLUGINS_DIR)).toBe(true);
  });

  it('自带的那份声明了工具，宿主不跑它就知道有哪些', async () => {
    const found = await discoverPlugins(userPluginsDir({}), new Set());

    const vision = found.find((one) => one.id === '@topos/plugin-vision');
    expect(vision?.manifest?.tools?.map((tool) => tool.name)).toEqual(['image_describe']);
  });

  it('用户装的也列出来，启用状态按记录来', async () => {
    const dir = userPluginsDir({ demo: manifestOf('@me/demo') });

    const found = await discoverPlugins(dir, new Set(['@me/demo']));

    expect(found.find((one) => one.id === '@me/demo')?.enabled).toBe(true);
  });

  it('同名以用户装的为准——他装了就说明他要那一份', async () => {
    const dir = userPluginsDir({ vision: manifestOf('@topos/plugin-vision') });

    const found = await discoverPlugins(dir, new Set());
    const vision = found.filter((one) => one.id === '@topos/plugin-vision');

    expect(vision).toHaveLength(1);
    expect(vision[0]?.root.startsWith(BUNDLED_PLUGINS_DIR)).toBe(false);
  });

  it('坏清单只坏它自己，其余照列', async () => {
    const dir = userPluginsDir({ good: manifestOf('@me/good') });
    fs.mkdirSync(path.join(dir, 'broken'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'broken', 'package.json'), '{ 这不是 JSON');

    const found = await discoverPlugins(dir, new Set());

    expect(found.some((one) => one.id === '@me/good')).toBe(true);
    expect(found.some((one) => one.error !== undefined)).toBe(true);
  });
});
