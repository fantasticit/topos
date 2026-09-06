import { useRef, useState } from 'react';

type ModelAction = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export interface DefaultModelSelection {
  readonly pendingId: string | undefined;
  readonly disabled: boolean;
  readonly select: (profileId: string) => void;
}

/** 模型中心共用一把选择锁，避免不同渠道同时改写默认模型。 */
export function useDefaultModelSelection(action: ModelAction | undefined): DefaultModelSelection {
  const pending = useRef(false);
  const [pendingId, setPendingId] = useState<string>();
  const select = (profileId: string) => {
    if (action === undefined || pending.current) {
      return;
    }
    pending.current = true;
    setPendingId(profileId);
    void action('model.select', { profileId })
      .catch(() => undefined)
      .finally(() => {
        pending.current = false;
        setPendingId(undefined);
      });
  };
  return { pendingId, disabled: action === undefined || pendingId !== undefined, select };
}
