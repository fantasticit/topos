import { externalInputContribution } from '@topos/plugin-node-api';

const MENTION = /@(?:expert|agent)\{([^{}|]+)(?:\|([^{}]*))?\}/gu;

/** 本机程序不认识 Topos 的成员引用记号；只保留给人读的标签。 */
export const localEnginesInputTransform = externalInputContribution({
  order: 200,
  transform: (_owner, text) =>
    text.replace(MENTION, (_match, id: string, label?: string) => `@${label || id}`),
});
