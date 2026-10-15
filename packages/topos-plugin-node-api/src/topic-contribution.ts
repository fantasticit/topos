import type { PluginControlContext } from './index.js';

export interface PluginTopicEvent {
  readonly cursor: string;
  readonly payload: unknown;
}

export interface PluginTopicRequest {
  readonly cursor?: string | undefined;
  readonly signal: AbortSignal;
}

export interface PluginTopicContribution {
  readonly api: 'topos.platform-topic.v1';
  readonly dataScope?: 'user' | undefined;
  subscribe(
    context: PluginControlContext,
    request: PluginTopicRequest,
  ): AsyncIterable<PluginTopicEvent> | Promise<AsyncIterable<PluginTopicEvent>>;
}

export function topicContribution(
  subscribe: PluginTopicContribution['subscribe'],
  options: Pick<PluginTopicContribution, 'dataScope'> = {},
): PluginTopicContribution {
  return Object.freeze({
    api: 'topos.platform-topic.v1',
    subscribe,
    ...(options.dataScope === undefined ? {} : { dataScope: options.dataScope }),
  });
}
