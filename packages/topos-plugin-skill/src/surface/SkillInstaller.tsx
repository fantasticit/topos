import { FolderOpen, UploadSimple } from '@phosphor-icons/react';
import { Alert, Button, Checkbox, Modal, Radio } from 'antd';
import { useEffect, useRef, useState } from 'react';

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
  const pickContainer = useRef<HTMLSpanElement>(null);
  const restorePickerFocus = useRef(false);
  const [source, setSource] = useState<'archive' | 'directory'>('archive');
  const [file, setFile] = useState<File>();
  const [directory, setDirectory] = useState('');
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [failure, setFailure] = useState('');
  const [failureSource, setFailureSource] = useState<'pick' | 'install'>('install');
  useEffect(() => {
    if (!picking && restorePickerFocus.current) {
      restorePickerFocus.current = false;
      pickContainer.current?.querySelector('button')?.focus();
    }
  }, [picking]);
  const planned = file === undefined ? '' : archiveSkillName(file.name);
  const clash =
    source === 'archive' && planned !== '' && props.items.some((item) => item.name === planned);
  const available =
    source === 'archive' ? file !== undefined : isAbsoluteDirectoryPath(directory.trim());
  const install = async (): Promise<void> => {
    if (busy || picking || !available || (clash && !force)) {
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
      setFailureSource('install');
      setFailure(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const pickDirectory = async (): Promise<void> => {
    if (busy || picking) {
      return;
    }
    setPicking(true);
    setFailure('');
    try {
      const path = await props.service.pickDirectory();
      if (path !== undefined) {
        setDirectory(path);
        setForce(false);
      }
    } catch (error) {
      setFailureSource('pick');
      setFailure(messageOf(error));
    } finally {
      restorePickerFocus.current = true;
      setPicking(false);
    }
  };
  return (
    <Modal
      open={props.open}
      title="安装技能"
      okText="安装"
      cancelText="关闭"
      okButtonProps={{ disabled: busy || picking || !available || (clash && !force) }}
      cancelButtonProps={{ disabled: busy || picking }}
      confirmLoading={busy}
      closable={!busy && !picking}
      keyboard={!busy && !picking}
      mask={{ closable: !busy && !picking }}
      onOk={() => void install()}
      onCancel={() => {
        if (!busy && !picking) {
          props.onClose();
        }
      }}
      destroyOnHidden
    >
      <Radio.Group
        className="skill-install-source"
        disabled={busy || picking}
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
          选择包含 SKILL.md 的文件夹；也可选择包含多个技能子文件夹的目录。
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
        <span ref={pickContainer}>
          <Button
            disabled={busy || picking}
            icon={<FolderOpen size={15} />}
            onClick={() => void pickDirectory()}
          >
            {picking ? '正在选择…' : '选择文件夹'}
          </Button>
        </span>
      )}
      {source !== 'directory' ? null : (
        <p className="skill-install-selection" aria-live="polite">
          {directory === '' ? '尚未选择文件夹' : directory}
        </p>
      )}
      {source !== 'archive' || file === undefined ? null : (
        <p className="skill-install-selection">
          将安装为 <code>{planned}</code> · {file.name}
        </p>
      )}
      {source === 'directory' || clash ? (
        <Checkbox
          checked={force}
          disabled={busy || picking}
          onChange={(event) => setForce(event.target.checked)}
        >
          如有同名技能，覆盖原有内容（不可撤销）
        </Checkbox>
      ) : null}
      {failure === '' ? null : (
        <Alert
          type="error"
          showIcon
          title={failureSource === 'pick' ? '选择文件夹失败' : '安装失败'}
          description={
            <>
              <span>{failure}</span>
              <br />
              {failureSource === 'pick'
                ? '请重新选择文件夹；如问题持续，请检查当前环境是否支持本地目录选择。'
                : '请检查安装来源和读取权限；如需替换同名技能，请勾选覆盖后重试。'}
            </>
          }
        />
      )}
    </Modal>
  );
}
