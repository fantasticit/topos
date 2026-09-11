import type { AgentProfile, LocalAgentProvider } from '../agent-profile.js';

export interface LocalAgentView {
  readonly provider: LocalAgentProvider;
  readonly command: string;
  readonly displayName: string;
  readonly version: string;
}

export interface TeamDraft {
  readonly name: string;
  readonly displayName: string;
  readonly description: string;
  readonly charter: string;
  readonly leader: string;
  readonly members: readonly {
    readonly name: string;
    readonly expert: string;
    readonly writable?: boolean | undefined;
  }[];
}

export interface CollaborationService {
  listAgents(workspaceId: string): Promise<readonly AgentProfile[]>;
  saveAgent(workspaceId: string, profile: AgentProfile): Promise<void>;
  removeAgent(workspaceId: string, id: string): Promise<void>;
  discoverLocal(workspaceId: string): Promise<readonly LocalAgentView[]>;
  probeRemote(
    workspaceId: string,
    agentCardUrl: string,
    bearerTokenEnv?: string,
  ): Promise<{ readonly name: string; readonly description?: string; readonly endpoint: string }>;
  saveTeam(workspaceId: string, draft: TeamDraft): Promise<void>;
  readTeam(workspaceId: string, name: string): Promise<TeamDraft>;
  removeTeam(workspaceId: string, name: string): Promise<void>;
}
