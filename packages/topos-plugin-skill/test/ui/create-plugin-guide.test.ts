import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, vi } from 'vitest';
import { createKernelPluginRegistry, parseKernelPluginManifest } from '@topos/core';
import { createUiExtensionRegistry, UI_SLOT_NAMES, type UiMountHandle } from '@topos/ui-extension';
import { BUILTIN_SKILLS_DIR, createBuiltinSkills } from '@/assets.js';

const skillRoot = path.join(BUILTIN_SKILLS_DIR, 'create-topos-plugin');
const template = path.join(skillRoot, 'assets', 'template');

it('开发指南模板的清单、工具和控制经真实注册面可执行并可卸载，不声明不可发现的CLI命令', async () => {
  const manifest = parseKernelPluginManifest(
    await readFile(path.join(template, 'package.json'), 'utf8'),
  );
  const entry = await import(pathToFileURL(path.join(template, manifest.entry)).href);
  const registry = createKernelPluginRegistry();
  await entry.activate(registry.forPlugin(manifest.id));
  expect(registry.capabilities.map((item) => item.contribution.id)).toEqual(
    manifest.registers.capabilities,
  );
  expect(registry.controlMethods.map((item) => item.contribution.name)).toEqual(
    manifest.registers.control,
  );
  const tools = Reflect.apply(registry.toolExtensions[0]!.extension, undefined, [{}]);
  expect(tools.map((tool: { name: string }) => tool.name)).toEqual(manifest.registers.tools);
  expect(await tools[0].execute({ text: 'payload' })).toMatchObject({
    ok: true,
    output: 'payload',
  });
  expect(await tools[0].execute({ text: 42 })).toMatchObject({ ok: false, code: 'invalid-input' });
  expect(
    await Reflect.apply(registry.controlMethods[0]!.contribution.run, undefined, [{}, {}]),
  ).toEqual({ ready: true });
  expect(manifest.registers.cli).toEqual([]);
  expect(registry.cliCommands).toEqual([]);
  registry.disposePlugin(manifest.id);
  expect(registry.controlMethods).toEqual([]);
  expect(registry.cliCommands).toEqual([]);
});

it('模板界面真实调用同owner控制面，更新复用容器，卸载撤销点击与迟到回写', async () => {
  const module = await import(pathToFileURL(path.join(template, 'ui/index.js')).href);
  const registry = createUiExtensionRegistry();
  const off = await registry.activate(module.owner, module.activateUi);
  const nav = registry.list('nav.item')[0]!;
  const route = registry.keyed('panes.route', nav.route)!;
  const call = vi.fn(async () => ({ ready: true }));
  const node = document.createElement('div');
  const handle = route.mount(
    node,
    { workspaceId: 'a' },
    { owner: module.owner, services: { control: { call } } },
  ) as UiMountHandle;
  const section = node.querySelector('section');
  handle.update({ workspaceId: 'b' });
  expect(node.querySelector('section')).toBe(section);
  expect(section?.dataset.workspaceId).toBe('b');
  const button = node.querySelector('button')!;
  button.click();
  await vi.waitFor(() =>
    expect(node.querySelector('output')?.textContent).toBe(JSON.stringify({ ready: true })),
  );
  expect(call).toHaveBeenCalledWith(`${module.owner}.status`);
  handle.dispose();
  button.click();
  expect(call).toHaveBeenCalledOnce();
  expect(node.childNodes).toHaveLength(0);
  off();
  expect(registry.list('nav.item')).toEqual([]);
});

it('指南的插槽契约目录与公开SDK保持一一对应', async () => {
  const guide = await createBuiltinSkills().load('create-topos-plugin');
  const slots = [
    ...guide!.matchAll(
      /^\|\s+`((?:transcript|panes|nav|composer|mention|settings)\.[^`]+)`\s+\|/gm,
    ),
  ].map((match) => match[1]);
  expect(slots).toEqual([...UI_SLOT_NAMES]);
});
