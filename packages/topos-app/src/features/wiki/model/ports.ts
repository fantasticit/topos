import type { WikiSnapshot } from '@topos/plugin-wiki/browser';

export interface WikiService {
  snapshot(workspaceId: string): Promise<WikiSnapshot>;
}
export interface WikiWorkspace {
  readonly id: string;
  readonly name?: string;
}
