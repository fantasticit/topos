/** 发行目录验证声明与真实 UI 产物，不假定每个插件都有工具或固定图标。 */
import { describe, expect, it } from 'vitest';
import { createPresentationRegistry, type PluginPresentationManifest } from '@topos/ui-extension';
import { BUILTIN_PLUGIN_MODULES } from '@/catalog';
import { BUILTIN_UI_MODULES } from '@/ui';
import { exposedToolName, MCP_PLUGIN_ID } from '@topos/plugin-mcp';
import * as automationUi from '@topos/plugin-automation/ui';

function verifyPresentation(
  owner: string,
  tools: readonly string[],
  presentation?: PluginPresentationManifest,
): void {
  expect(Object.keys(presentation?.tools ?? {}).sort()).toEqual([...tools].sort());
  const registry = createPresentationRegistry();
  const dispose = registry.register(owner, presentation ?? {});
  try {
    for (const name of tools) {
      const value = registry.tool(name);
      expect(value?.owner).toBe(owner);
      expect(value?.label.trim()).not.toBe('');
      expect(value?.label).not.toBe(name);
      expect(value?.tone.trim()).not.toBe('');
      expect(value?.icon.trim()).not.toBe('');
      if (value?.icon.includes(':')) {
        expect(registry.icon(value.icon)?.owner).toBe(owner);
      }
    }
    for (const pattern of presentation?.toolPatterns ?? []) {
      const name = `${pattern.prefix}provider${pattern.separator}operation`;
      expect(registry.tool(name)).toMatchObject({
        owner,
        label: `${pattern.labelPrefix} · provider · operation`,
        icon: pattern.icon,
        tone: pattern.tone,
        output: pattern.output,
      });
    }
  } finally {
    dispose();
  }
  expect(tools.filter((name) => registry.tool(name) !== undefined)).toEqual([]);
  for (const pattern of presentation?.toolPatterns ?? []) {
    expect(registry.tool(`${pattern.prefix}provider${pattern.separator}operation`)).toBeUndefined();
  }
}

describe('官方 UI 发行呈现', () => {
  it('定时任务目录直接保留插件入口，新增模块字段不会被包装对象丢弃', () => {
    expect(BUILTIN_UI_MODULES.find((module) => module.owner === automationUi.owner)).toBe(
      automationUi,
    );
  });
  it('真实动态工具命名仍命中发行模式，移除模式不会让空静态清单掩盖缺失', () => {
    const registry = createPresentationRegistry();
    try {
      BUILTIN_UI_MODULES.forEach((module) =>
        registry.register(module.owner, module.presentation ?? {}),
      );
      const name = exposedToolName('fixture-server', 'fixture_operation');
      expect(registry.tool(name)?.owner).toBe(MCP_PLUGIN_ID);
      expect(registry.tool(name)?.label).not.toBe(name);
      registry.disposeOwner(MCP_PLUGIN_ID);
      expect(registry.tool(name)).toBeUndefined();
    } finally {
      BUILTIN_UI_MODULES.forEach((module) => registry.disposeOwner(module.owner));
    }
  });
  it('真实目录工具声明与 UI 呈现按 owner 双向一致', () => {
    const declarations = [
      ...new Set(BUILTIN_PLUGIN_MODULES.flatMap((one) => one.manifest.registers.tools ?? [])),
    ].sort();
    const presented = BUILTIN_UI_MODULES.flatMap((one) =>
      Object.keys(one.presentation?.tools ?? {}),
    ).sort();
    expect(presented).toEqual(declarations);
    const uiOwners = BUILTIN_PLUGIN_MODULES.filter(
      (one) => (one.manifest.registers.ui?.length ?? 0) > 0,
    )
      .map((one) => one.manifest.id)
      .sort();
    expect(BUILTIN_UI_MODULES.map((one) => one.owner).sort()).toEqual(uiOwners);
    const registry = createPresentationRegistry();
    try {
      for (const module of BUILTIN_UI_MODULES) {
        registry.register(module.owner, module.presentation ?? {});
        verifyPresentation(
          module.owner,
          BUILTIN_PLUGIN_MODULES.find((one) => one.manifest.id === module.owner)?.manifest.registers
            .tools ?? [],
          module.presentation,
        );
      }
      expect(declarations.filter((name) => registry.tool(name) === undefined)).toEqual([]);
    } finally {
      BUILTIN_UI_MODULES.forEach((module) => registry.disposeOwner(module.owner));
    }
  });

  it('关闭子代理呈现不撤销团队自己提供的专家创建工具呈现', () => {
    const registry = createPresentationRegistry();
    try {
      BUILTIN_UI_MODULES.forEach((module) =>
        registry.register(module.owner, module.presentation ?? {}),
      );
      registry.disposeOwner('@topos/plugin-subagent');
      expect(registry.tool('expert_create')?.owner).toBe('@topos/plugin-team');
    } finally {
      BUILTIN_UI_MODULES.forEach((module) => registry.disposeOwner(module.owner));
    }
  });

  it('相同验收接受仅提示词插件，以及声明自有图标和动态工具模式的新插件', () => {
    verifyPresentation('fixture-prompt-only', []);
    const owner = 'fixture-new-plugin';
    const icon = `${owner}:probe`;
    const descriptor = { label: '探针', tone: 'cyan', icon, output: 'plain' as const };
    verifyPresentation(owner, ['fixture_probe'], {
      icons: { [icon]: { paths: ['M2 2 L22 22'] } },
      tools: { fixture_probe: descriptor },
      toolPatterns: [
        { ...descriptor, prefix: 'fixture__', separator: '__', labelPrefix: '探针连接' },
      ],
    });
  });

  it('漏声明工具或引用未提供的自有图标仍被同一审核拒绝', () => {
    expect(() => verifyPresentation('fixture', ['fixture_probe'], {})).toThrow();
    expect(() =>
      verifyPresentation('fixture', ['fixture_probe'], {
        tools: {
          fixture_probe: { label: '探针', icon: 'fixture:missing', tone: 'cyan', output: 'plain' },
        },
      }),
    ).toThrow();
  });
});
