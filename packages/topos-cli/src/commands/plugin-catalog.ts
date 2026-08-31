import type { KernelPluginRegistrar, PluginControlContext } from '@topos/core';

/** 只读目录由贡献者提供，命令行不维护插件类型闭表。 */
export async function pluginCatalogItems(
  methods: KernelPluginRegistrar['controlMethods'],
  group: string,
  context: PluginControlContext,
  params: Readonly<Record<string, unknown>>,
): Promise<readonly unknown[]> {
  return Promise.all(
    methods
      .filter((entry) => entry.contribution.catalog === group)
      .map((entry) => entry.contribution.run(context, params)),
  );
}

export async function pluginReservedCommandNames(
  methods: KernelPluginRegistrar['controlMethods'],
  context: PluginControlContext,
  workspaceId: string,
): Promise<readonly string[]> {
  const items = await pluginCatalogItems(methods, 'reserved-command-names', context, {
    workspaceId,
  });
  return [
    ...new Set(
      items.flatMap((value) =>
        Array.isArray(value)
          ? value.filter((name): name is string => typeof name === 'string')
          : [],
      ),
    ),
  ];
}
