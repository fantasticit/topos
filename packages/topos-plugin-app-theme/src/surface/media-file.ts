/** 读取与封面提取只在用户明确导入后进行；所有对象地址均随操作收场。 */
export function fileBase64(file: Blob, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    reader.onloadend = () => signal.removeEventListener('abort', abort);
    reader.onerror = () => reject(new Error('无法读取所选文件。请重新选择。'));
    reader.onabort = () => reject(new DOMException('已取消导入', 'AbortError'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });
}
export async function videoPoster(file: File, signal: AbortSignal): Promise<Blob> {
  const video = document.createElement('video');
  const object = URL.createObjectURL(file);
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(new DOMException('已取消导入', 'AbortError'));
      signal.addEventListener('abort', abort, { once: true });
      const cleanup = () => signal.removeEventListener('abort', abort);
      video.onloadeddata = () => {
        cleanup();
        resolve();
      };
      video.onerror = () => {
        cleanup();
        reject(new Error('视频无法解码。请选择本机能够播放的 MP4 文件。'));
      };
      signal.throwIfAborted();
      video.src = object;
      video.load();
    });
    signal.throwIfAborted();
    const scale = Math.min(1, 1024 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const drawing = canvas.getContext('2d');
    if (!drawing) {
      throw new Error('当前环境无法生成视频封面。请选择图片背景。');
    }
    drawing.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('封面无法生成，请重新选择视频。'))),
        'image/png',
      ),
    );
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(object);
  }
}
