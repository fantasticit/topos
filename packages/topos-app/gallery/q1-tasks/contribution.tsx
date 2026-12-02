import * as React from 'react';
import * as antd from 'antd';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import type { PreviewState } from './fixtures.js';
/** 只在开发预览中加载调用方指定的本地贡献；不枚举贡献身份，不接宿主。 */
export function ContributionPreview(props: { state: PreviewState }) {
  const [node, setNode] = React.useState<React.ReactNode>(<antd.Skeleton active />);
  React.useEffect(() => {
    let current = true;
    const path = new URLSearchParams(location.search).get('entry');
    if (path === null || !path.startsWith('/@fs/')) {
      setNode(
        <antd.Alert
          type="warning"
          title="未选择本地预览"
          description="请从界面初稿索引打开完整入口。"
        />,
      );
      return undefined;
    }
    setNode(<antd.Skeleton active />);
    const url = new URL(path, location.origin);
    void import(/* @vite-ignore */ url.href)
      .then((module) => {
        if (typeof module.createPreview !== 'function') {
          throw new Error('预览模块未提供入口');
        }
        if (current) {
          setNode(module.createPreview({ React, antd, AppModal, state: props.state }));
        }
      })
      .catch(() => {
        if (current) {
          setNode(
            <antd.Alert
              type="error"
              title="无法打开本地预览"
              description="请检查贡献预览的文件位置后重试。"
            />,
          );
        }
      });
    return () => {
      current = false;
    };
  }, [props.state]);
  return <>{node}</>;
}
