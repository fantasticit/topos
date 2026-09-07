import type { WikiSnapshot } from '@topos/plugin-wiki/browser';

export interface WikiService {
  remove?(workspaceId: string, path: string): Promise<void>;
  snapshot(workspaceId: string): Promise<WikiSnapshot>;
}
export interface WikiWorkspace {
  readonly id: string;
  readonly name?: string;
}
