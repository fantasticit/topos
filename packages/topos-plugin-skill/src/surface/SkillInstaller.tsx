import { UploadSimple } from '@phosphor-icons/react';
import { Alert, Button, Checkbox, Input, Modal, Radio } from 'antd';
import { useRef, useState } from 'react';

import type { SkillSurfaceItem } from '../browser.js';
import { archiveSkillName, messageOf } from './skill-model.js';
import { isAbsoluteDirectoryPath, type SkillSurfaceService } from './skill-surface-service.js';

export function SkillInstaller(props: {
  readonly open: boolean;
  readonly items: readonly SkillSurfaceItem[];
  readonly service: SkillSurfaceService;
  readonly onClose: () => void;
  readonly onInstalled: (names: readonly string[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<'archive' | 'directory'>('archive');
  const [file, setFile] = useState<File>();
  const [directory, setDirectory] = useState('');
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const planned = file === undefined ? '' : archiveSkillName(file.name);
  const clash =
    source === 'archive' && planned !== '' && props.items.some((item) => item.name === planned);
  const available =
    source === 'archive' ? file !== undefined : isAbsoluteDirectoryPath(directory.trim());
  const install = async (): Promise<void> => {
    if (busy || !available || (clash && !force)) {
      return;
    }
    setBusy(true);
    setFailure('');
    try {
      const names =
        source === 'directory'
          ? await props.service.installDirectory(directory.trim(), force)
          : await props.service.installArchive(file!, force);
      props.onInstalled(names);
      setFile(undefined);
      setDirectory('');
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
      okButtonProps={{ disabled: busy || !available || (clash && !force) }}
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
      <Radio.Group
        className="skill-install-source"
        disabled={busy}
        value={source}
        onChange={(event) => {
          setSource(event.target.value as 'archive' | 'directory');
          setForce(false);
          setFailure('');
        }}
      >
        <Radio value="archive">压缩包</Radio>
        <Radio value="directory">本地文件夹</Radio>
      </Radio.Group>
      {source === 'archive' ? (
        <p className="skill-install-hint">上传 ZIP、TGZ、TAR.GZ 或 TAR 压缩包。</p>
      ) : (
        <p className="skill-install-hint">
          输入本机目录的绝对路径。目录或其技能子目录须包含 SKILL.md。
        </p>
      )}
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
      {source === 'archive' ? (
        <Button
          disabled={busy}
          icon={<UploadSimple size={15} />}
          onClick={() => input.current?.click()}
        >
          选择压缩包
        </Button>
      ) : (
        <Input
          aria-label="文件夹路径"
          disabled={busy}
          placeholder="输入本机文件夹的绝对路径"
          value={directory}
          onChange={(event) => {
            setDirectory(event.currentTarget.value);
            setFailure('');
          }}
        />
      )}
      {source !== 'archive' || file === undefined ? null : (
        <p className="skill-install-selection">
          将安装为 <code>{planned}</code> · {file.name}
        </p>
      )}
      {source === 'directory' || clash ? (
        <Checkbox
          checked={force}
          disabled={busy}
          onChange={(event) => setForce(event.target.checked)}
        >
          如有同名技能，覆盖原有内容（不可撤销）
        </Checkbox>
      ) : null}
      {failure === '' ? null : (
        <Alert
          type="error"
          showIcon
          title="安装失败"
          description={
            <>
              <span>{failure}</span>
              <br />
              请检查安装来源和读取权限；如需替换同名技能，请勾选覆盖后重试。
            </>
          }
        />
      )}
    </Modal>
  );
}
