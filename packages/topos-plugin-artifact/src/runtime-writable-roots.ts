import { mkdir, stat } from 'node:fs/promises';
import { resolveWithinWorkspace, type WorkspaceContext } from '@topos/core';
import { draftsDirnameOf, outputDirnameOf, type ArtifactRuntimeConfig } from './runtime.js';

/** 产物能力自行初始化落点，只声明受控工作区内的路径，不替宿主开放用户目录。 */
export async function artifactWritableRoots(
  workspace: WorkspaceContext,
  config: ArtifactRuntimeConfig,
): Promise<readonly string[]> {
  const root = workspace.scope.root;
  const directories = [outputDirnameOf(config), draftsDirnameOf(config)].map((name) => {
    const target = resolveWithinWorkspace(root, name, workspace.process.pathResolver);
    if (target === root) {
      throw new Error('产物落点不能覆盖整个工作区。请选择工作区内的子目录。');
    }
    return target;
  });
  if (
    !(await stat(root).then(
      () => true,
      () => false,
    ))
  ) {
    return [];
  }
  const prepared = await Promise.all(
    directories.map(async (target) => {
      try {
        await mkdir(target, { recursive: true });
        return target;
      } catch {
        return undefined;
      }
    }),
  );
  return prepared.filter((target): target is string => target !== undefined);
}
