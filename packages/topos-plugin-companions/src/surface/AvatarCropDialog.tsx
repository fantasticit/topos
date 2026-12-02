import { useEffect, useRef, useState } from 'react';
import { Slider, Spin } from 'antd';
import { EditorDialog } from '@topos/ui/v6.js';
import styles from './avatar-field.module.css';

export function AvatarCropDialog({
  file,
  onClose,
  onChange,
}: {
  file: File;
  onClose: () => void;
  onChange: (value: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<ImageBitmap>();
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [horizontal, setHorizontal] = useState(50);
  const [vertical, setVertical] = useState(50);
  useEffect(() => {
    let active = true;
    let bitmap: ImageBitmap | undefined;
    void createImageBitmap(file)
      .then((loaded) => {
        bitmap = loaded;
        if (!active) {
          loaded.close();
          return;
        }
        if (loaded.width * loaded.height > 16777216) {
          setError('图片分辨率过高，请选择不超过 1600 万像素的图片。');
          return;
        }
        setImage(loaded);
      })
      .catch(() => {
        if (active) {
          setError('图片无法读取，请关闭后重新选择 PNG、JPEG 或 WebP 文件。');
        }
      });
    return () => {
      active = false;
      bitmap?.close();
    };
  }, [file]);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context || !image) {
      return;
    }
    const size = Math.min(image.width, image.height) / zoom;
    const x = ((image.width - size) * horizontal) / 100;
    const y = ((image.height - size) * vertical) / 100;
    context.clearRect(0, 0, 256, 256);
    context.drawImage(image, x, y, size, size, 0, 0, 256, 256);
  }, [image, zoom, horizontal, vertical]);
  return (
    <EditorDialog
      open
      title="裁切头像"
      onClose={onClose}
      submitLabel="使用头像"
      disabled={!image || Boolean(error)}
      disabledReason={error || '正在读取图片，请稍候。'}
      onSubmit={async () => {
        const value = canvas.current!.toDataURL('image/jpeg', 0.85);
        if (value.length > 128023) {
          setError('图片处理后仍超过 96 KB，请重新选择图片。');
          throw new Error('头像超过大小限制');
        }
        onChange(value);
      }}
    >
      {error ? <p role="alert">{error}</p> : null}
      {!image && !error ? <Spin /> : null}
      <canvas
        ref={canvas}
        width={256}
        height={256}
        className={styles.preview}
        aria-label="正方形头像预览"
      />
      <label>
        缩放
        <Slider
          aria-label="头像缩放"
          min={1}
          max={3}
          step={0.05}
          value={zoom}
          onChange={setZoom}
          disabled={!image}
        />
      </label>
      <label>
        水平位置
        <Slider
          aria-label="头像水平位置"
          value={horizontal}
          onChange={setHorizontal}
          disabled={!image}
        />
      </label>
      <label>
        垂直位置
        <Slider
          aria-label="头像垂直位置"
          value={vertical}
          onChange={setVertical}
          disabled={!image}
        />
      </label>
    </EditorDialog>
  );
}
