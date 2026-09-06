import type { TeamBoardData } from '@/features/conversation/model/activity/team-board-data.js';
import { type QueueReceipt } from '@/features/conversation/model/queue/queue-types.js';
export interface ConversationService {
  readonly beginQueuedEdit: (sessionId: string, id: string) => Promise<QueueReceipt>;
  readonly cancelQueuedEdit: (sessionId: string, id: string) => Promise<QueueReceipt>;
  readonly promoteQueued: (sessionId: string, id: string) => Promise<QueueReceipt>;
  readonly removeQueued: (sessionId: string, id: string) => Promise<QueueReceipt>;
  readonly reorderQueue: (sessionId: string, ids: readonly string[]) => Promise<QueueReceipt>;
  readonly updateQueued: (sessionId: string, id: string, text: string) => Promise<QueueReceipt>;
  readonly readTeamBoard: (query: {
    team: string;
    workspaceId?: string;
    topic?: string;
    sinceSeq?: number;
  }) => Promise<TeamBoardData>;
  readonly attach: (sessionId: string) => void;
}
