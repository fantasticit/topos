import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { itemQuery } from './reader.js';
import { localRepository } from './repository.js';
import { repositoryPreferences } from './repository-preference.js';

const MCP = '@topos/plugin-mcp';

export const GITHUB_METHODS = ['github.repository', 'github.items'] as const;

function workspaceOf(context: PluginControlContext, input: Record<string, unknown>): string {
  const { workspaceId } = input;
  if (typeof workspaceId !== 'string' || context.workspaceId !== workspaceId) {
    throw new Error('当前工作区已变化，请重新打开 GitHub 页面。');
  }
  return workspaceId;
}

async function repositoryOf(
  context: PluginControlContext,
  input: Record<string, unknown>,
  workspaceId: string,
) {
  const project = input.project;
  if (
    project !== undefined &&
    (typeof project !== 'string' || project.length === 0 || project.length > 4096)
  ) {
    throw new Error('请选择有效的本地仓库目录。');
  }
  const directory = project ?? (await context.workspace?.rootOf(workspaceId));
  return directory === undefined
    ? { root: null, repos: [] }
    : localRepository(directory, context.signal);
}

async function repositorySelection(
  context: PluginControlContext,
  input: Record<string, unknown>,
  workspaceId: string,
) {
  const preferences = repositoryPreferences(context, workspaceId);
  const saved =
    input.project === undefined && input.remember !== true ? await preferences?.read() : undefined;
  const stored = saved && (await localRepository(saved.root, context.signal));
  const repository = stored?.repos.length
    ? stored
    : await repositoryOf(context, input, workspaceId);
  const wanted = input.repo ?? saved?.repo;
  const selected = repository.repos.find((repo) => repo === wanted) ?? repository.repos[0];
  if (input.remember === true) {
    if (
      repository.root === null ||
      selected === undefined ||
      (wanted !== undefined && wanted !== selected)
    ) {
      throw new Error('所选目录未关联此 GitHub 仓库。请选择包含 GitHub 远端的本地仓库。');
    }
    if (preferences === undefined) {
      throw new Error('当前无法保存仓库选择，请重新打开应用后重试。');
    }
    await preferences.write({ root: repository.root, repo: selected });
  }
  return selected === undefined ? repository : { ...repository, selected };
}

export const githubControl = controlContribution(GITHUB_METHODS, async (context, method, input) => {
  const workspaceId = workspaceOf(context, input);
  if (method === 'github.repository') {
    return repositorySelection(context, input, workspaceId);
  }
  const repository = await repositoryOf(context, input, workspaceId);
  const query = itemQuery(input);
  if (
    repository.root === null ||
    !repository.repos.some((repo) => repo.toLowerCase() === query.repo.toLowerCase())
  ) {
    throw new Error('仓库与本地 Git 远端不匹配，请重新选择仓库。');
  }
  if (!context.peers) {
    throw new Error('外部工具不可用，请在插件设置中启用。');
  }
  return context.peers.call(
    MCP,
    'mcp.connector-read',
    {
      ...query,
      provider: 'github',
      reportAccessFailure: query.number === undefined,
    },
    { signal: context.signal },
  );
});
