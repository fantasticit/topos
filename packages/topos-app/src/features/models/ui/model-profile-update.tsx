import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { confirmOverlay } from '../../../shared/ui/AppOverlay.js';
import { ReferenceImpact } from './model-center-view.js';
import type { ProfileDraft } from './model-profile-form.js';

export type ModelAction = (method: string, params: Record<string, unknown>) => Promise<unknown>;

function incompatibleReferencesOf(error: unknown): readonly string[] | undefined {
  const data = (error as { data?: unknown } | null)?.data;
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }
  const details = data as { code?: unknown; references?: unknown };
  return details.code === 'MODEL_REFERENCES_INCOMPATIBLE' &&
    Array.isArray(details.references) &&
    details.references.every((reference) => typeof reference === 'string')
    ? details.references
    : undefined;
}

async function confirmReferenceCleanup(
  run: ModelAction,
  id: string,
  draft: ProfileDraft,
  initialReferences: readonly string[],
): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    let references = initialReferences;
    const confirmation = confirmOverlay({
      title: '确认修改模型分类？',
      content: <ReferenceImpact references={references} />,
      okText: '保存并解除不兼容引用',
      cancelText: '取消',
      onOk: async () => {
        try {
          await run('model.profile.update', {
            id,
            ...draft,
            confirmedIncompatibleReferences: references,
          });
          resolve(true);
        } catch (error: unknown) {
          const latest = incompatibleReferencesOf(error);
          if (latest !== undefined) {
            references = latest;
            confirmation.update({ content: <ReferenceImpact references={references} /> });
          } else {
            reject(error);
          }
          throw error;
        }
      },
      onCancel: () => resolve(false),
    });
  });
}

export async function updateProfile(
  run: ModelAction,
  initial: ListedModel,
  draft: ProfileDraft,
): Promise<boolean> {
  try {
    await run('model.profile.update', { id: initial.id, ...draft });
    return true;
  } catch (error: unknown) {
    const references = incompatibleReferencesOf(error);
    if (references === undefined) {
      throw error;
    }
    return confirmReferenceCleanup(run, initial.id, draft, references);
  }
}
