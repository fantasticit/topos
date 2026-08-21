/**
 * **一个只贡献专家的插件，它的专家真的进得了模型看见的那份清单。**
 *
 * 这条用例的判据是 `topos-expert-market` D2 那一格改过之后的版本：「装得进插件目录」
 * 不算做完——**「出现在插件页」和「它的专家真能被召唤」之间隔着整个注册面**。
 * 于是这里走的是一整条真链：真目录、真 `package.json`、真 `import()`、真账本文件，
 * 最后落在 `expertCatalogOf` 的输出上（那正是喂给模型的那份字符串）。
 *
 * 把 `composition/kernel-plugins.ts` 里收集专家来源那一段短路（收了不交出去），
 * 或把组合根那层叠加拆掉，这里要当场红。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { expertCatalogOf } from '@/composition/catalog';
import {
  bootKernelPlugins,
  createKernelPluginRegistry,
  type KernelPluginExpertContribution,
} from '@/composition/kernel-plugins';
import { expertsWithPlugins } from '@/composition/plugin-experts';
import { CompositionError } from '@/composition/errors';
import type { ExpertSource } from '@/expert/types';
import { createAgentHomeLayout } from '@/scope/home';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeHome(): string {
  const home = mkdtempSync(path.join(tmpdir(), 'topos-plugin-experts-'));
  roots.push(home);
  return home;
}

/**
 * 在 `<home>/plugins/<id>/` 下种一个**只贡献专家**的内核插件。
 *
 * 入口是独立的 `.mjs`，引不到 `@topos/core`——它拿得到的一切都来自
 * `activate(registry)` 那一个入参，与真机上的形态一致。
 */
function plantExpertPlugin(home: string, id: string, expert: string, description: string): void {
  const root = path.join(home, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      // **只有专家这一档**：它一个工具、一个事件、一个拦截器都不注册。
      toposKernel: { entry: 'index.mjs', registers: { experts: [expert] } },
    }),
  );
  const config = JSON.stringify({ name: expert, description, tools: [] });
  writeFileSync(
    path.join(root, 'index.mjs'),
    'export function activate(registry) {\n' +
      `  const body = ${JSON.stringify(config)};\n` +
      '  registry.addExpertSource({\n' +
      `    load: async (name) => (name === '${expert}' ? body : null),\n` +
      `    list: async () => ['${expert}'],\n` +
      '  });\n' +
      '}\n',
  );
}

async function bootExperts(home: string): Promise<readonly KernelPluginExpertContribution[]> {
  const registrar = createKernelPluginRegistry();
  await bootKernelPlugins({
    layout: createAgentHomeLayout(home),
    registry: registrar,
    registryFor: (pluginId) => registrar.forPlugin(pluginId),
    confirm: async () => true,
  });
  return registrar.expertSources;
}

/** 一份就地写死的专家来源，替工作区/用户级那两层出场。 */
function memoryExperts(entries: Record<string, string>): ExpertSource {
  return {
    load: async (name) => entries[name] ?? null,
    list: async () => Object.keys(entries),
  };
}

describe('插件贡献的专家：从磁盘上的一个包到模型看见的那份清单', () => {
  it('一个只贡献专家的插件装得进，而且它的专家出现在 expertCatalogOf 的输出里', async () => {
    const home = makeHome();
    plantExpertPlugin(home, 'acme-experts', 'pixel', '像素君：只读地看图，不改任何文件');

    const contributed = await bootExperts(home);
    const catalog = await expertCatalogOf(expertsWithPlugins(memoryExperts({}), contributed));

    expect(catalog).toContain('pixel');
    expect(catalog).toContain('像素君：只读地看图，不改任何文件');
  });

  it('没人点头的插件一个专家都不贡献：授信仍是唯一的闸，专家这条路不绕开它', async () => {
    const home = makeHome();
    plantExpertPlugin(home, 'acme-experts', 'pixel', '像素君');
    const registrar = createKernelPluginRegistry();
    await bootKernelPlugins({
      layout: createAgentHomeLayout(home),
      registry: registrar,
      registryFor: (pluginId) => registrar.forPlugin(pluginId),
      confirm: async () => false,
    });

    const catalog = await expertCatalogOf(
      expertsWithPlugins(memoryExperts({}), registrar.expertSources),
    );

    expect(registrar.expertSources).toEqual([]);
    expect(catalog).not.toContain('pixel');
  });

  it('贡献是记在名下的：撞车时说得出是哪两个插件，而不是只说"有人撞了"', async () => {
    const home = makeHome();
    plantExpertPlugin(home, 'acme-experts', 'pixel', '像素君');

    const contributed = await bootExperts(home);

    expect(contributed.map((one) => one.pluginId)).toEqual(['acme-experts']);
  });
});

describe('叠加顺序：用户自己写的压过插件带来的，插件压不过内置', () => {
  it('工作区里同名的那份赢——插件顶得掉用户自己写的专家，等于改配置改不动', async () => {
    const home = makeHome();
    plantExpertPlugin(home, 'acme-experts', 'pixel', '插件带来的那一份');
    const contributed = await bootExperts(home);

    const mine = memoryExperts({
      pixel: JSON.stringify({ name: 'pixel', description: '我自己改过的那一份', tools: [] }),
    });
    const catalog = await expertCatalogOf(expertsWithPlugins(mine, contributed));

    expect(catalog).toContain('我自己改过的那一份');
    expect(catalog).not.toContain('插件带来的那一份');
  });

  it('一个插件都没装时拿到的就是原来那个来源：叠加不许改变"没有插件"这件事', async () => {
    const base = memoryExperts({ a: '{}' });

    expect(expertsWithPlugins(base, [])).toBe(base);
  });
});

describe('两个插件带来同名专家：报出来，不静默盖掉', () => {
  it('列清单时当场抛，且两个插件的 id 都在错里', async () => {
    const home = makeHome();
    plantExpertPlugin(home, 'acme-experts', 'researcher', 'A 家的调研员');
    plantExpertPlugin(home, 'other-experts', 'researcher', 'B 家的调研员');
    const contributed = await bootExperts(home);
    const experts = expertsWithPlugins(memoryExperts({}), contributed);

    await expect(experts.list()).rejects.toThrow(CompositionError);
    await expect(experts.list()).rejects.toThrow(/acme-experts/);
    await expect(experts.list()).rejects.toThrow(/other-experts/);
  });

  it('按名取的那条路也抛：只挡住列清单等于换个入口就悄悄拿到了其中一个', async () => {
    const home = makeHome();
    plantExpertPlugin(home, 'acme-experts', 'researcher', 'A 家的调研员');
    plantExpertPlugin(home, 'other-experts', 'researcher', 'B 家的调研员');
    const contributed = await bootExperts(home);

    await expect(
      expertsWithPlugins(memoryExperts({}), contributed).load('researcher'),
    ).rejects.toThrow(CompositionError);
  });

  /**
   * **撞车只在插件之间是错**。工作区/用户级那一层同名是**功能**（越靠近具体场景的
   * 越说了算，`overlaySource` 的既有语义），因此它不能被这条判定顺手拖下水。
   */
  it('自己写的那份与插件同名不算撞车：那是覆盖，是这条叠加链本来的意思', async () => {
    const home = makeHome();
    plantExpertPlugin(home, 'acme-experts', 'researcher', '插件带来的');
    const contributed = await bootExperts(home);

    const mine = memoryExperts({
      researcher: JSON.stringify({ name: 'researcher', description: '我的', tools: [] }),
    });

    await expect(expertsWithPlugins(mine, contributed).list()).resolves.toContain('researcher');
  });
});
