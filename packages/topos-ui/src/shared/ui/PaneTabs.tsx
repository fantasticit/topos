import { Tabs, type TabsProps } from 'antd';

/** 独立页面的页签导航。标题与导航分开，整行细线由页签底边绘制。 */
export function PaneTabs(props: TabsProps) {
  return <Tabs {...props} data-pane-tabs="true" />;
}
