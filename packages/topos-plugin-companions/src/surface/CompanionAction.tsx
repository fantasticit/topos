import { useEffect, useRef, useState } from 'react';
import { DangerConfirmation } from '@topos/ui/v6.js';
import type { Companion } from '../types.js';
import type { CompanionPort } from './port.js';

export function CompanionAction({
  port,
  companion,
  action,
  done,
}: {
  port: CompanionPort;
  companion: Companion;
  action: string;
  done: () => void;
}) {
  const [open, setOpen] = useState(true);
  const started = useRef(false);
  const [error, setError] = useState('');
  const reset = companion.builtin && action === 'delete';
  const pin = action === 'pin';
  const kind = pin ? 'pin' : 'delete';
  const key = reset ? 'reset' : kind;
  const titles = { pin: '调整置顶', reset: '重置伙伴资料', delete: '删除伙伴' };
  const descriptions = {
    pin: '更改当前伙伴在侧栏中的排列优先级。',
    reset: '恢复默认名称、头像与人设。已有对话和记忆将保留。',
    delete: '伙伴将从侧栏移除，停止相关执行。已有历史记录将保留。',
  };
  useEffect(() => {
    if (!pin || started.current) {
      return;
    }
    started.current = true;
    void port
      .write('companions.follow', {
        id: companion.id,
        expectedRevision: companion.revision,
        followed: !companion.followed,
      })
      .then(() => port.openSession(companion.canonicalSessionId))
      .then(done)
      .catch(() => {
        setError('置顶状态未更改，请重新打开菜单后重试。');
      });
  }, [port, companion, pin, done]);
  if (pin) {
    return <p role={error ? 'alert' : 'status'}>{error || '正在保存置顶状态…'}</p>;
  }
  return (
    <DangerConfirmation
      open={open}
      title={titles[key]}
      confirmLabel="确认"
      onClose={() => {
        setOpen(false);
        done();
      }}
      onConfirm={async () => {
        if (pin) {
          await port.write('companions.follow', {
            id: companion.id,
            expectedRevision: companion.revision,
            followed: !companion.followed,
          });
        } else if (reset) {
          await port.write('companions.reset', {
            id: companion.id,
            expectedRevision: companion.revision,
          });
          await port.read('companions.ensure-main', { id: companion.id });
        } else {
          await port.write('companions.set-status', {
            id: companion.id,
            expectedRevision: companion.revision,
            status: 'deleted',
          });
        }
        done();
      }}
    >
      {descriptions[key]}
    </DangerConfirmation>
  );
}
