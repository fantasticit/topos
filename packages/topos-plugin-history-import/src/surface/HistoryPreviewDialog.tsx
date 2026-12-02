import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { useState, useSyncExternalStore } from 'react';
import { Table } from 'antd';
import { ActionButton, Checkbox } from '@topos/ui/v6.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import type { HistoryController } from './history-controller.js';
export function HistoryPreviewDialog({ controller }: { controller: HistoryController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [confirmed, setConfirmed] = useState(false);
  const preview = state.preview;
  if (!preview) {
    return null;
  }
  const close = () => {
    if (!state.pending) {
      controller.closePreview();
    }
  };
  return (
    <AppModal
      open
      title="预览独立任务副本"
      width={760}
      onCancel={close}
      closable={!state.pending}
      keyboard={!state.pending}
      mask={{ closable: false }}
      footer={
        <div className="history-import-toolbar">
          <BackButton disabled={state.pending} onClick={close}>
            返回列表
          </BackButton>
          <ActionButton
            loading={state.pending}
            disabled={!confirmed || preview.publisher !== 'available'}
            onClick={() => void controller.commit()}
          >
            导入独立副本
          </ActionButton>
        </div>
      }
    >
      <div className="history-import-reader">
        {state.error ? <p role="alert">{state.error}</p> : null}
        {preview.publisher !== 'available' ? (
          <p role="status" className="history-import-note">
            任务创建能力未连接。可检查消息与迁移限制，当前不会导入任务。
          </p>
        ) : null}
        <Table
          size="small"
          rowKey="key"
          dataSource={preview.history.messages}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          locale={{ emptyText: '没有可迁入的对话正文' }}
          columns={[
            {
              title: '角色',
              dataIndex: 'role',
              width: 80,
              render: (role: string) => (role === 'user' ? '用户' : '助手'),
            },
            {
              title: '正文',
              dataIndex: 'text',
              render: (text: string) => <div className="history-import-message">{text}</div>,
            },
          ]}
        />
        {preview.history.evidence.length ? (
          <section>
            <h3>只读证据</h3>
            <Table
              size="small"
              rowKey="key"
              dataSource={preview.history.evidence}
              pagination={{ pageSize: 5, showSizeChanger: false }}
              columns={[
                {
                  title: '原始工具记录',
                  dataIndex: 'text',
                  render: (text: string) => <pre className="history-import-message">{text}</pre>,
                },
              ]}
            />
          </section>
        ) : null}
        <section>
          <h3>迁移限制</h3>
          <ul>
            {preview.history.losses.map((loss, index) => (
              <li key={index}>{loss}</li>
            ))}
          </ul>
        </section>
        <Checkbox
          disabled={state.pending || preview.publisher !== 'available'}
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
        >
          我已核对正文和迁移限制
        </Checkbox>
      </div>
    </AppModal>
  );
}
