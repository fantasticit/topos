/** 显式初始化时消费只读模板目录；插件拥有模板，宿主只负责安全、幂等写入。 */
import { lstat, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  activateKernelPluginDefinitions,
  createKernelPluginRegistry,
  type KernelPluginDefinition,
  type KernelPluginRegistry,
  type WorkspaceContext,
} from '@topos/core';
import { BUILTIN_PLUGIN_MODULES } from '@topos/builtin-plugins';
import { enabledPluginCapabilities } from './plugin-capabilities.js';
import type { EnvTable } from './config.js';

interface ScaffoldOptions {
  readonly definitions?: readonly KernelPluginDefinition<KernelPluginRegistry>[];
  readonly env?: EnvTable;
}
interface Template {
  readonly path: string;
  readonly contents: string;
}

function templatesOf(value: unknown): readonly Template[] {
  if (!Array.isArray(value)) {
    throw new Error('插件样例目录无效：需要模板列表。');
  }
  return value.map((item: unknown) => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('path' in item) ||
      !('contents' in item) ||
      typeof item.path !== 'string' ||
      typeof item.contents !== 'string'
    ) {
      throw new Error('插件样例模板缺少路径或文本内容。');
    }
    const segments = item.path.split('/');
    if (
      item.path.includes('\\') ||
      item.path.includes('\0') ||
      path.isAbsolute(item.path) ||
      segments.some((part) => part === '' || part === '.' || part === '..')
    ) {
      throw new Error('插件样例路径必须位于工作区内。');
    }
    return { path: item.path, contents: item.contents };
  });
}

async function collectTemplates(
  workspace: WorkspaceContext,
  options: ScaffoldOptions,
): Promise<readonly Template[]> {
  const registry = createKernelPluginRegistry();
  try {
    await activateKernelPluginDefinitions(registry, options.definitions ?? BUILTIN_PLUGIN_MODULES, {
      provenance: 'builtin',
    });
    const enabled = enabledPluginCapabilities(registry.capabilities, options.env ?? {});
    const disabled = new Set(
      registry.capabilities
        .filter((one) => !enabled.has(one.contribution.id))
        .map((one) => one.pluginId),
    );
    const templates = new Map<string, Template>();
    for (const { pluginId, contribution } of registry.controlMethods) {
      if (disabled.has(pluginId) || contribution.catalog !== 'workspace-scaffold') {
        continue;
      }
      const rows = templatesOf(
        await contribution.run(
          { process: workspace.process, adapters: {} },
          { workspaceId: workspace.workspaceId },
        ),
      );
      for (const template of rows) {
        const previous = templates.get(template.path);
        if (previous !== undefined && previous.contents !== template.contents) {
          throw new Error('不同插件声明了冲突的工作区样例。');
        }
        templates.set(template.path, template);
      }
    }
    return [...templates.values()];
  } finally {
    registry.dispose();
  }
}

async function assertSafeParents(root: string, relative: string): Promise<void> {
  let parent = root;
  for (const segment of relative.split('/').slice(0, -1)) {
    parent = path.join(parent, segment);
    try {
      if ((await lstat(parent)).isSymbolicLink()) {
        throw new Error('插件样例父目录不能是符号链接。');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }
}

/** 只在用户显式初始化时调用，不在每次打开工作区时创建文件。 */
export async function scaffoldWorkspace(
  workspace: WorkspaceContext,
  options: ScaffoldOptions = {},
): Promise<readonly string[]> {
  const root = workspace.scope.paths.dir;
  const templates = await collectTemplates(workspace, options);
  for (const template of templates) {
    await assertSafeParents(root, template.path);
  }
  const written: string[] = [];
  for (const template of templates) {
    const file = path.join(root, template.path);
    await mkdir(path.dirname(file), { recursive: true });
    try {
      await writeFile(file, template.contents, { encoding: 'utf8', flag: 'wx' });
      written.push(template.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }
  }
  return written;
}
