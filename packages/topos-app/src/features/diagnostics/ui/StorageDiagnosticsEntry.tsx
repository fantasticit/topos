import { useEffect, useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';
import { DiagnosticsExportDialog } from './DiagnosticsExportDialog.js';
/** 存储页仅挂同一诊断入口，不拥有第二套收集流程。 */
export function StorageDiagnosticsEntry({ visible }: { visible: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!visible) {
      setOpen(false);
    }
  }, [visible]);
  if (!visible) {
    return null;
  }
  return (
    <>
      <ActionButton onClick={() => setOpen(true)}>导出诊断</ActionButton>
      {open ? <DiagnosticsExportDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
