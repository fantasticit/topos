import { Modal } from 'antd';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { DiagnosticsPickerModal } from '@/surface/diagnostics/ui/DiagnosticsPickerModal.js';
import '@/surface/standalone.css';

function Fixture() {
  const [pickerOpen, setPickerOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    // 让外层 portal 后创建：同层级时它会真实挡住导出选择弹窗。
    const timer = setTimeout(() => setSettingsOpen(true), 50);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <DiagnosticsPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onLoad={async () => ({ tasks: [], sessions: [], unreadableWorkspaces: [] })}
        onConfirm={() => undefined}
      />
      <Modal open={settingsOpen} title="设置" footer={null} zIndex={1000}>
        诊断信息
      </Modal>
      <output data-picker-closed={String(!pickerOpen)} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
