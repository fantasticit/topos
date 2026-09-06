import { asModelDoc } from '@/features/models/data/models-parse.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';

export function modelListOf(value: unknown): {
  currentModelId: string | null;
  models: ListedModel[];
  channels: import('@/platform/host/contracts/model-listings.js').ListedModelChannel[];
} {
  const parsed = asModelDoc(value);
  return { currentModelId: parsed.currentId, models: parsed.profiles, channels: parsed.channels };
}
