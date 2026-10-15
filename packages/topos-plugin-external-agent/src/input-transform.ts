import { externalInputContribution } from '@topos/plugin-node-api';

const MENTION = /@(?:expert|agent)\{([^{}|]+)(?:\|([^{}]*))?\}/gu;

/** 外部运行时不认识 Topos 的 Agent mention；只保留给人读的标签。 */
export const externalAgentInputTransform = externalInputContribution({
  order: 200,
  transform: (_owner, text) =>
    text.replace(MENTION, (_match, id: string, label?: string) => `@${label || id}`),
});
