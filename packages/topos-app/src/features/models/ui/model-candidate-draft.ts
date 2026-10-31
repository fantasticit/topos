import { type CatalogCandidate } from '@/platform/host/contracts/model-listings.js';
import { purposeOptionOf, type ModelPurposeOption } from '../model/model-purpose-options.js';
import {
  emptyProfileDraft,
  type EditablePurpose,
  type ProfileDraft,
} from './model-profile-form.js';

/** 目录候选的别名：优先用资料里的产品名；重名时加序号，不让用户在添加时解决这件事。 */
export function uniqueAlias(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) {
    return base;
  }
  let index = 2;
  while (taken.has(`${base} ${index}`)) {
    index += 1;
  }
  return `${base} ${index}`;
}

/**
 * 把一个候选变成待保存的模型。
 *
 * 模态以资料为准，资料没有时取用途的缺省模态。`suggestedThinking` 只有宿主判定可靠时才有，
 * 这里不从 `thinking` 能力事实自己拼配置：能力事实是「支持」，配置会进真实请求。
 * `defaults` 不写 `maxOutputTokens`：那是请求参数，资料里的是上限事实。
 */
export function draftOfCandidate(input: {
  readonly channelId: string;
  readonly candidate: CatalogCandidate;
  readonly purpose: EditablePurpose;
  readonly alias: string;
  readonly options: readonly ModelPurposeOption[];
  readonly catalogVersion?: string | undefined;
}): ProfileDraft {
  const { candidate, purpose } = input;
  const option = purposeOptionOf(purpose, input.options);
  const thinking = purpose === 'chat' ? candidate.suggestedThinking : undefined;
  const hasFacts = Object.keys(candidate.sources).length > 0;
  return {
    ...emptyProfileDraft(input.channelId, candidate.id),
    displayName: input.alias,
    purpose,
    inputModalities: candidate.inputModalities ?? option.inputModalities,
    outputModalities: candidate.outputModalities ?? option.outputModalities,
    defaults: { purpose },
    ...(thinking === undefined ? {} : { thinking }),
    ...(candidate.contextWindow === undefined ? {} : { contextWindow: candidate.contextWindow }),
    ...(hasFacts
      ? {
          knowledge: {
            ...(candidate.maxOutputTokens === undefined
              ? {}
              : { maxOutputTokens: candidate.maxOutputTokens }),
            ...(candidate.dimensions === undefined ? {} : { dimensions: candidate.dimensions }),
            ...(candidate.toolCalls === undefined ? {} : { toolCalls: candidate.toolCalls }),
            ...(candidate.thinking === undefined ? {} : { thinking: candidate.thinking }),
            ...(candidate.displayName === undefined ? {} : { displayName: candidate.displayName }),
            ...(candidate.releaseDate === undefined ? {} : { releaseDate: candidate.releaseDate }),
            sources: candidate.sources,
            ...(input.catalogVersion === undefined ? {} : { catalogVersion: input.catalogVersion }),
          },
        }
      : {}),
  };
}
