import { ActionButton } from '@topos/ui/v6.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';

export function PreferenceState(props: {
  loading: boolean;
  error: string;
  retry: () => Promise<void>;
}) {
  if (props.loading) {
    return <WaitSkeleton label="正在读取设置" />;
  }
  return props.error === '' ? null : (
    <div role="alert">
      <p>{props.error}</p>
      <ActionButton onClick={() => void props.retry()}>重试</ActionButton>
    </div>
  );
}
