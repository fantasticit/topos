export interface AssistantProfile {
  id: string;
  name: string;
  revision: number;
  workspaceId: string;
  modelProfileId?: string;
  sandboxMode: 'read-only' | 'workspace-write';
  enabled: boolean;
  sessionId: string;
}
export interface AssistantListing {
  assistants: AssistantProfile[];
  workspaces: { id: string; name: string }[];
}
export interface AssistantPort {
  load(): Promise<AssistantListing>;
  local?(workspaceId?: string): Promise<AssistantProfile>;
  save(draft: Record<string, unknown>): Promise<AssistantProfile>;
  remove(id: string, revision: number): Promise<unknown>;
  open(id: string): Promise<AssistantProfile>;
}
