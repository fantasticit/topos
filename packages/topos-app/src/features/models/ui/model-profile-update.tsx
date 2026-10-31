import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { confirmOverlay } from '../../../shared/ui/AppOverlay.js';
import type { ProfileDraft } from './model-profile-form.js';

export type ModelAction = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export function ReferenceImpact(props: { references: readonly string[] }) {
  return props.references.length === 0 ? (
    <p data-model-reference-impact="none">该模型当前未被任何功能使用。</p>
  ) : (
    <div data-model-reference-impact={String(props.references.length)}>
      <p>确认后将解除以下引用：</p>
      <ul>
        {props.references.map((reference) => (
          <li key={reference}>{reference}</li>
        ))}
      </ul>
    </div>
  );
}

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
  attempt: (references: readonly string[]) => Promise<unknown>,
  initialReferences: readonly string[],
): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    let references = initialReferences;
    const confirmation = confirmOverlay({
      title: '确认修改模型用途？',
      content: <ReferenceImpact references={references} />,
      okText: '保存并解除不兼容引用',
      cancelText: '取消',
      onOk: async () => {
        try {
          await attempt(references);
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

/**
 * 先不带确认地提交；宿主说引用会失效时，按它给的快照问一次用户再带上快照重提。
 * 快照在确认期间变了，宿主会再拒一次，这里换上新快照继续问。
 */
export async function withReferenceConfirmation(
  attempt: (confirmed: readonly string[] | undefined) => Promise<unknown>,
): Promise<boolean> {
  try {
    await attempt(undefined);
    return true;
  } catch (error: unknown) {
    const references = incompatibleReferencesOf(error);
    if (references === undefined) {
      throw error;
    }
    return confirmReferenceCleanup(attempt, references);
  }
}

export async function updateProfile(
  run: ModelAction,
  initial: ListedModel,
  draft: ProfileDraft,
): Promise<boolean> {
  /* 手动来源由宿主比对后记录；`draft.knowledge` 只负责原样带回。 */
  return withReferenceConfirmation((confirmed) =>
    run('model.profile.update', {
      id: initial.id,
      ...draft,
      ...(confirmed === undefined ? {} : { confirmedIncompatibleReferences: confirmed }),
    }),
  );
}
