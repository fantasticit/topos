import { useRef, useState } from 'react';
import { Button } from 'antd';
import { IdentityAvatar } from '@topos/ui/v6.js';

export function AvatarField({
  name,
  value,
  onChange,
}: {
  name: string;
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  return (
    <div>
      <Button
        type="text"
        aria-label="更换头像"
        onClick={() => file.current?.click()}
        style={{ height: 64 }}
      >
        <IdentityAvatar name={name} src={value} size={56} />
      </Button>
      <input
        hidden
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(event) => {
          const selected = event.target.files?.[0];
          if (!selected) {
            return;
          }
          if (
            selected.size > 96000 ||
            !['image/png', 'image/jpeg', 'image/webp'].includes(selected.type)
          ) {
            setError('请选择小于 96 KB 的 PNG、JPEG 或 WebP 头像。');
            return;
          }
          const reader = new FileReader();
          reader.onload = () => {
            onChange(String(reader.result));
            setError('');
          };
          reader.onerror = () => setError('头像无法读取，请重新选择文件。');
          reader.readAsDataURL(selected);
        }}
      />
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
