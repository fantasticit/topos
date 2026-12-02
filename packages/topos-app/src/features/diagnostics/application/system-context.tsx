import type { StatsOverview } from '../model/observability-types.js';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SystemPort } from '../model/system-types.js';
import type { LicenseInfo, TaskChoice } from '../model/system-types.js';
export interface SystemSettingsAccess {
  renderSourceIcon?: ((sourceKey: string | null, name?: string) => ReactNode) | undefined;
  loadStats?: (() => Promise<StatsOverview>) | undefined;
  distributionLicenses?: readonly LicenseInfo[] | undefined;
  port?: SystemPort | undefined;
  sources: readonly { id: string; displayName: string }[];
  tasks: readonly TaskChoice[];
  openTask(task: TaskChoice): void | Promise<void>;
}
const Context = createContext<SystemSettingsAccess>({
  sources: [],
  tasks: [],
  openTask: () => undefined,
});
export function SystemSettingsProvider(
  props: SystemSettingsAccess & { children: ReactNode; enabled?: boolean },
) {
  const [catalog, setCatalog] = useState<{ port: SystemPort; tasks: TaskChoice[] }>();
  useEffect(() => {
    let active = true;
    const port = props.port;
    if (port && props.enabled) {
      void port.request<TaskChoice[]>('session.list-all').then(
        (rows) => {
          if (active && Array.isArray(rows)) {
            setCatalog({
              port,
              tasks: rows.filter(
                (one) => typeof one.workspaceId === 'string' && typeof one.sessionId === 'string',
              ),
            });
          }
        },
        () => undefined,
      );
    }
    return () => {
      active = false;
    };
  }, [props.port, props.enabled]);
  const value = useMemo(() => {
    const all = [...(catalog?.port === props.port ? (catalog?.tasks ?? []) : []), ...props.tasks];
    const tasks = [
      ...new Map(
        all.map((one) => [JSON.stringify([one.workspaceId, one.sessionId]), one]),
      ).values(),
    ];
    return {
      renderSourceIcon: props.renderSourceIcon,
      loadStats: props.loadStats,
      port: props.port,
      sources: props.sources,
      tasks,
      openTask: props.openTask,
      distributionLicenses: props.distributionLicenses,
    };
  }, [
    catalog,
    props.renderSourceIcon,
    props.loadStats,
    props.port,
    props.sources,
    props.tasks,
    props.openTask,
    props.distributionLicenses,
  ]);
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}
export const useSystemSettings = () => useContext(Context);
