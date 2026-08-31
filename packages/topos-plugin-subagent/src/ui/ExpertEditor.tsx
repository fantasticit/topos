import { Button, Modal, Segmented } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { UiServices, UiTextEditorInput } from '@topos/ui-extension';
import styles from './app-panes.module.css';
import { ExpertCardPreview } from './AssetPreview.js';

function Content(props: {
  source: boolean;
  text: string;
  onChange: (text: string) => void;
  services: UiServices;
}) {
  const container = useRef<HTMLDivElement>(null);
  const change = useRef(props.onChange);
  change.current = props.onChange;
  const input = useRef<UiTextEditorInput>({
    text: props.text,
    label: '专家配置源码',
    onChange: (text) => change.current(text),
  });
  input.current = { ...input.current, text: props.text };
  const mounted = useRef<{ update(input: UiTextEditorInput): void; dispose(): void } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (container.current === null) {
      return;
    }
    const port = props.source ? props.services.sourceEditor : props.services.markdown;
    if (port === undefined) {
      container.current.textContent = input.current.text;
      return;
    }
    const handle = port.mount(container.current, input.current);
    mounted.current = handle;
    return () => {
      handle.dispose();
      mounted.current = undefined;
    };
  }, [props.source, props.services]);
  useEffect(() => {
    mounted.current?.update(input.current);
  }, [props.text]);
  return <div ref={container} data-expert-editor-mode={props.source ? 'source' : 'preview'} />;
}

export function ExpertEditor(props: {
  name: string;
  body: string;
  services: UiServices;
  onSave: (body: string) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(props.body);
  const [source, setSource] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal
      open
      centered
      width={920}
      title={props.name}
      onCancel={props.onClose}
      footer={
        <Button
          type="primary"
          data-asset-save={props.name}
          onClick={() => {
            void props
              .onSave(draft)
              .then(props.onClose, (failure: unknown) => setError(String(failure)));
          }}
        >
          保存到当前工作区
        </Button>
      }
    >
      <div
        data-asset-editor={props.name}
        data-asset-editor-kind="expert"
        data-asset-write-scope="workspace"
      >
        <p className={styles.hint}>
          保存仅写入当前工作区。若与内置或用户级的同名资产重名，工作区中的这一份将优先生效，另外两层保持不变。
        </p>
        <div className={styles.modeBar}>
          <Segmented
            value={source ? 'source' : 'preview'}
            options={[
              { value: 'preview', label: <span data-asset-mode="preview">预览</span> },
              { value: 'source', label: <span data-asset-mode="source">源码</span> },
            ]}
            onChange={(value) => setSource(value === 'source')}
          />
        </div>
        {error === '' ? null : <p role="alert">{error}</p>}
        {source ? (
          <Content source text={draft} onChange={setDraft} services={props.services} />
        ) : (
          <ExpertCardPreview body={draft} />
        )}
      </div>
    </Modal>
  );
}
