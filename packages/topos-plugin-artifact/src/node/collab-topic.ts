import { ControlError } from '@topos/core/plugin-control';
import { topicContribution } from '@topos/plugin-node-api';

import { collabClient, type createCollabClient } from './collab-client.js';

export const COLLAB_CHANGED_TOPIC = 'artifact.collab.changed';

export function collabTopicFor(client: ReturnType<typeof createCollabClient>) {
  return topicContribution((context, request) => {
    if (context.userId === undefined) {
      throw new ControlError('USER_REQUIRED', '请先选择用户后重试。');
    }
    return client.subscribe(`${context.home}\0${context.userId}`, request.signal);
  });
}

export const collabChangedTopic = collabTopicFor(collabClient);
