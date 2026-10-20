import { UploadSimple } from '@phosphor-icons/react';
import { Alert, Button, Checkbox, Modal } from 'antd';
import { useRef, useState } from 'react';

import type { SkillSurfaceItem } from '../browser.js';
import { archiveSkillName, messageOf } from './skill-model.js';
import type { SkillSurfaceService } from './skill-surface-service.js';

export function SkillInstaller(props: {
  readonly open: boolean;
  readonly items: readonly SkillSurfaceItem[];
  readonly service: SkillSurfaceService;
  readonly onClose: () => void;
  readonly onInstalled: (names: readonly string[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const planned = file === undefined ? '' : archiveSkillName(file.name);
  const clash = planned !== '' && props.items.some((item) => item.name === planned);
  const install = async (): Promise<void> => {
    if (file === undefined || (clash && !force)) {
      return;
    }
    setBusy(true);
    setFailure('');
    try {
      props.onInstalled(await props.service.installArchive(file, force));
      setFile(undefined);
      setForce(false);
    } catch (error) {
      setFailure(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={props.open}
      title="安装技能"
      okText="安装"
      cancelText="关闭"
      okButtonProps={{ disabled: file === undefined || (clash && !force) }}
      cancelButtonProps={{ disabled: busy }}
      confirmLoading={busy}
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: !busy }}
      onOk={() => void install()}
      onCancel={() => {
        if (!busy) {
          props.onClose();
        }
      }}
      destroyOnHidden
    >
      <p className="skill-install-hint">上传 ZIP、TGZ、TAR.GZ 或 TAR 压缩包。</p>
      <input
        ref={input}
        hidden
        type="file"
        accept=".zip,.tgz,.tar.gz,.tar"
        onChange={(event) => {
          setFile(event.currentTarget.files?.[0]);
          setForce(false);
          setFailure('');
          event.currentTarget.value = '';
        }}
      />
      <Button icon={<UploadSimple size={15} />} onClick={() => input.current?.click()}>
        选择压缩包
      </Button>
      {file === undefined ? null : (
        <p className="skill-install-selection">
          将安装为 <code>{planned}</code> · {file.name}
        </p>
      )}
      {clash ? (
        <Checkbox checked={force} onChange={(event) => setForce(event.target.checked)}>
          覆盖已安装的同名技能（原有内容将被替换，且不可撤销）
        </Checkbox>
      ) : null}
      {failure === '' ? null : <Alert type="error" showIcon title={failure} />}
    </Modal>
  );
}
