import {
  listBackgroundProcesses,
  stopBackgroundProcess,
} from '@/features/conversation/data/activity/background-commands.js';
import { readTeamBoard } from '@/features/conversation/data/activity/board-commands.js';
import {
  beginQueuedEdit,
  cancelQueuedEdit,
  promoteQueued,
  removeQueued,
  reorderQueue,
  updateQueued,
} from '@/features/conversation/data/queue/queue-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ConversationService } from '../model/conversation-service.js';
export function createConversationService(
  bridge: HostBridge | undefined,
): ConversationService | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return {
    beginQueuedEdit: (sessionId, id) => beginQueuedEdit(bridge, sessionId, id),
    cancelQueuedEdit: (sessionId, id) => cancelQueuedEdit(bridge, sessionId, id),
    promoteQueued: (sessionId, id) => promoteQueued(bridge, sessionId, id),
    removeQueued: (sessionId, id) => removeQueued(bridge, sessionId, id),
    reorderQueue: (sessionId, ids) => reorderQueue(bridge, sessionId, ids),
    updateQueued: (sessionId, id, text) => updateQueued(bridge, sessionId, id, text),
    readTeamBoard: (query) => readTeamBoard(bridge, query),
    listBackgroundProcesses: (sessionId) => listBackgroundProcesses(bridge, sessionId),
    stopBackgroundProcess: (sessionId, processId) =>
      stopBackgroundProcess(bridge, sessionId, processId),
    attach: (sessionId) => bridge.attach(sessionId),
  };
}
