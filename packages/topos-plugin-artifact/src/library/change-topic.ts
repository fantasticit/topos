import { topicContribution } from '@topos/plugin-node-api';

import { libraryChanges } from './change-feed.js';

export { LIBRARY_CHANGED_TOPIC } from '../surface/surface-id.js';

/** 资料库变更源经平台主题交给界面；订阅随宿主的中止信号收口。 */
export const libraryChangedTopic = topicContribution((_context, request) =>
  libraryChanges.subscribe(request.signal),
);
