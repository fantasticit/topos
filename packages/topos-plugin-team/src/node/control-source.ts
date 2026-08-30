import type { ExpertPackageManifest, LoadedExpertPackage, WorkspaceContext } from '@topos/core';
import { packageListing, type AssetListing } from '@topos/plugin-subagent/node';
import { expertPackageTeams, teamFromExpertPackage, overlayTeams } from '../from-package.js';
import { teamDisplayOf } from '../display.js';
import type { TeamConfig, TeamSource } from '../types.js';
import { createNodeTeamSource } from './source.js';

export function teamSourceFor(
  workspace: WorkspaceContext,
  packages: readonly LoadedExpertPackage[],
): TeamSource {
  return overlayTeams(
    createNodeTeamSource({ dir: workspace.scope.paths.teams }),
    expertPackageTeams(
      packages.filter((one) => one.manifest.kind === 'team').map((one) => one.roster),
    ),
  );
}

function membersOf(
  config: TeamConfig,
  people?: ExpertPackageManifest['people'],
): AssetListing['members'] {
  return teamDisplayOf(config).members.map((one) => {
    const avatar = people?.get(one.name)?.avatar ?? one.avatar;
    return {
      id: one.name,
      displayName: one.displayName,
      profession: one.profession,
      role: one.role,
      ...(avatar === undefined ? {} : { avatar }),
    };
  });
}

export async function teamListings(
  workspace: WorkspaceContext,
  packages: readonly LoadedExpertPackage[],
): Promise<readonly AssetListing[]> {
  const own = createNodeTeamSource({ dir: workspace.scope.paths.teams });
  const names = await own.list();
  const bundled = packages
    .filter((one) => one.manifest.kind === 'team' && !names.includes(one.manifest.id))
    .map((one) => ({
      ...packageListing(workspace.process.layout.pluginsDir, one),
      members: membersOf(teamFromExpertPackage(one.roster), one.manifest.people),
    }));
  const local = await Promise.all(
    names.map(async (name): Promise<AssetListing> => {
      const config = await own.load(name).catch(() => null);
      return {
        kind: 'team',
        id: name,
        lead: config?.leader ?? name,
        description: config?.description ?? '',
        ...(config?.displayName === undefined ? {} : { displayName: config.displayName }),
        displayDescription: config?.displayDescription ?? config?.description ?? '',
        tags: config?.tags ?? [],
        quickPrompts: [],
        members: config === null ? [] : membersOf(config),
        skills: config?.skills ?? [],
        source: 'team-md',
        removable: true,
      };
    }),
  );
  return [...local, ...bundled];
}
