import { Button, ConfigProvider, Modal, Space } from 'antd';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { antdTheme } from '@/shared/theme/antd-theme.js';
import { ComposerThinking } from '@/features/conversation/ui/composer/ComposerThinking.js';
import {
  emptyProfileDraft,
  ProfileFields,
  validProfileDraft,
  type ProfileDraft,
} from '@/features/models/ui/model-profile-form.js';
import styles from '@/features/models/ui/model-profile-form.module.css';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';

function ThinkingPreview() {
  const [scheme, setScheme] = useState<'light' | 'dark'>('light');
  const [open, setOpen] = useState(true);
  const [selection, setSelection] = useState<string>();
  const [draft, setDraft] = useState<ProfileDraft>({
    ...emptyProfileDraft('preview', 'model-a'),
    displayName: '对话模型',
    thinking: {
      kind: 'levels',
      mapping: 'reasoning_effort',
      defaultValue: 'medium',
      options: [
        { value: 'none', off: true, enabled: true },
        { value: 'low', enabled: true },
        { value: 'medium', enabled: true },
        { value: 'high', enabled: true },
      ],
    },
  });
  useEffect(() => {
    document.documentElement.dataset.scheme = scheme;
  }, [scheme]);
  return (
    <ConfigProvider theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
      <main style={{ padding: 24 }}>
        <Space>
          <Button onClick={() => setScheme(scheme === 'light' ? 'dark' : 'light')}>切换主题</Button>
          <Button onClick={() => setOpen(true)}>修改模型配置</Button>
          <ComposerThinking
            config={draft.thinking}
            value={selection}
            onChange={setSelection}
            onConfigure={() => setOpen(true)}
          />
        </Space>
        <Modal
          open={open}
          title="修改模型配置"
          width={880}
          centered
          classNames={{ body: styles.profileEditorBody ?? '' }}
          onCancel={() => setOpen(false)}
          footer={
            <Space>
              <Button onClick={() => setScheme(scheme === 'light' ? 'dark' : 'light')}>
                切换主题
              </Button>
              <Button
                disabled={!validProfileDraft(draft)}
                type="primary"
                onClick={() => setOpen(false)}
              >
                保存
              </Button>
            </Space>
          }
        >
          <ProfileFields value={draft} onChange={setDraft} />
        </Modal>
      </main>
    </ConfigProvider>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<ThinkingPreview />);
}
