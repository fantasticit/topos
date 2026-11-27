import { createRoot } from 'react-dom/client';
import { Alert } from 'antd';
import { SurfaceDesignGallery } from './surface-design-preview.js';
import { designPreviewScenes } from './design-preview-fixtures.js';

const query = new URLSearchParams(location.search);
const entry = query.get('entry') ?? query.get('scene');
const scene = designPreviewScenes.find((item) => item.id === entry) ?? designPreviewScenes[0];
const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    scene === undefined ? (
      <Alert type="error" title="未找到界面初稿" description="请检查图册样例是否完整。" />
    ) : (
      <SurfaceDesignGallery scenes={designPreviewScenes} initialEntry={scene.id} />
    ),
  );
}
