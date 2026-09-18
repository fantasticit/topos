import type { WikiSnapshot } from '@topos/plugin-wiki/browser';

export interface WikiService {
  image?(workspaceId: string, path: string): Promise<string>;
  remove?(workspaceId: string, path: string): Promise<void>;
  rename?(workspaceId: string, path: string, name: string): Promise<string>;
  snapshot(workspaceId: string): Promise<WikiSnapshot>;
}
export interface WikiWorkspace {
  readonly id: string;
  readonly name?: string;
}
