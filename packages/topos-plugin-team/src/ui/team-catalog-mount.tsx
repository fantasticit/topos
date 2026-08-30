import { Alert } from 'antd';
import { useEffect, useState } from 'react';
import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiMount, UiServices } from '@topos/ui-extension';
import { PluginServicesProvider } from '@topos/plugin-subagent/ui';
import { TeamCatalog } from './TeamCatalog.js';
import { owner } from './projection.js';

function namesOf(raw: unknown): readonly string[] {
  const names = typeof raw === 'object' && raw !== null && 'names' in raw ? raw.names : raw;
  return Array.isArray(names)
    ? names.filter((item): item is string => typeof item === 'string')
    : [];
}

function TeamDirectory(props: { workspaceId: string; services: UiServices }) {
  const [teams, setTeams] = useState<readonly string[]>([]);
  const [error, setError] = useState('');
  const { control } = props.services;
  useEffect(() => {
    let current = true;
    setTeams([]);
    setError('');
    void control?.call(`${owner}.team-list`, { workspaceId: props.workspaceId }).then(
      (raw) => {
        if (current) {
          setTeams(namesOf(raw));
        }
      },
      (failure: unknown) => {
        if (current) {
          setError(String(failure));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [control, props.workspaceId]);
  const read = async (name: string): Promise<string | undefined> => {
    try {
      const raw = await control?.call(`${owner}.team-read`, {
        workspaceId: props.workspaceId,
        name,
      });
      return typeof raw === 'object' &&
        raw !== null &&
        'body' in raw &&
        typeof raw.body === 'string'
        ? raw.body
        : undefined;
    } catch (failure) {
      setError(String(failure));
      return undefined;
    }
  };
  return (
    <PluginServicesProvider owner={owner} services={props.services}>
      {error === '' ? null : <Alert type="error" title={error} />}
      <TeamCatalog teams={teams} onReadTeam={read} />
    </PluginServicesProvider>
  );
}

export const mountTeamCatalog: UiMount = (container, initial, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (input: unknown): void =>
    root.render(
      <TeamDirectory
        workspaceId={(input as { workspaceId?: string }).workspaceId ?? ''}
        services={context.services}
      />,
    );
  update(initial);
  return { update, dispose: () => root.unmount() };
};
