import { HiddenFileInput } from '@topos/ui/v6.js';
import { useRef, useState } from 'react';
import { Button, Popover } from 'antd';
import { Camera } from '@topos/ui/icons.js';
import { IdentityAvatar } from '@topos/ui/v6.js';
import { AvatarCropDialog } from './AvatarCropDialog.js';
import { AVATAR_PRESETS, avatarSource } from './avatar-presets.js';
import styles from './avatar-field.module.css';

export function AvatarField({
  name,
  value,
  onChange,
}: {
  name: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const source = avatarSource(value);
  const hasIdentity = Boolean(source || name.trim());
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File>();
  const [error, setError] = useState('');
  const select = (value: string | undefined) => {
    onChange(value);
    setOpen(false);
    setError('');
  };
  return (
    <div className={styles.field}>
      <Popover
        trigger="click"
        open={open}
        onOpenChange={setOpen}
        placement="bottomLeft"
        content={
          <div className={styles.choices}>
            <span>内置头像</span>
            <div className={styles.presets}>
              {AVATAR_PRESETS.map((one) => (
                <Button
                  key={one.id}
                  type="text"
                  className={styles.preset!}
                  aria-label={`选择${one.name}头像`}
                  onClick={() => select(one.id)}
                >
                  <IdentityAvatar name={one.name} src={one.src} size={48} />
                </Button>
              ))}
            </div>
            <Button
              onClick={() => {
                setOpen(false);
                input.current?.click();
              }}
            >
              上传图片
            </Button>
            <Button type="text" onClick={() => select(undefined)}>
              使用名称首字
            </Button>
            <small>PNG、JPEG 或 WebP，最大 5 MiB</small>
          </div>
        }
      >
        <Button type="text" aria-label="更换头像" className={styles.trigger!}>
          {hasIdentity ? (
            <IdentityAvatar name={name} src={source} size={56} />
          ) : (
            <Camera size={24} aria-hidden="true" />
          )}
          {hasIdentity ? <span className={styles.changeLabel}>更换头像</span> : null}
          {hasIdentity ? (
            <span className={styles.camera}>
              <Camera size={16} aria-hidden="true" />
            </span>
          ) : null}
        </Button>
      </Popover>
      <HiddenFileInput
        ref={input}

        accept="image/png,image/jpeg,image/webp"
        onChange={(event) => {
          const selected = event.target.files?.[0];
          event.target.value = '';
          if (!selected) {
            return;
          }
          if (
            selected.size > 5 * 1024 * 1024 ||
            !['image/png', 'image/jpeg', 'image/webp'].includes(selected.type)
          ) {
            setError('请选择不超过 5 MiB 的 PNG、JPEG 或 WebP 图片。');
            return;
          }
          setError('');
          setFile(selected);
        }}
      />
      {file ? (
        <AvatarCropDialog file={file} onClose={() => setFile(undefined)} onChange={select} />
      ) : null}
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
