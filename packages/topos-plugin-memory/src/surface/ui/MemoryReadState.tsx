import { Alert } from 'antd';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';

export function MemoryReadState(props: { readonly error: string; readonly waiting: boolean }) {
  if (props.error !== '') {
    return (
      <Alert
        type="error"
        showIcon
        data-memory-error="true"
        title="无法读取记忆"
        description={props.error}
      />
    );
  }
  return props.waiting ? <WaitSkeleton label="正在读取记忆" /> : null;
}
