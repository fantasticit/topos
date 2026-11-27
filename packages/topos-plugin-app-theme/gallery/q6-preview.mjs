/** 仅供离线 gallery；控件从预览承载器注入，不调用真实服务。 */
const TITLE = '外观',
  DESCRIPTION = '本机图片与动态壁纸导入',
  PLACEMENT = 'settings';
export function createPreview(kit) {
  return {
    title: TITLE,
    description: DESCRIPTION,
    placement: PLACEMENT,
    Component: (props) => kit.React.createElement(Preview, { ...props, kit }),
  };
}
function Preview({ state, kit }) {
  const { React, antd, button, row, group } = kit;
  const h = React.createElement;
  const [open, setOpen] = React.useState(true);
  const [phase, setPhase] = React.useState('ready');
  const [reduce, setReduce] = React.useState(false);
  return h(
    'div',
    { className: 'q6-stack' },
    group(
      '主题与壁纸',
      row(
        '主题模式',
        '使用中性亮暗主题，壁纸不改变文字对比度。',
        h(antd.Segmented, { options: ['跟随系统', '亮色', '暗色'], defaultValue: '跟随系统' }),
      ),
      row(
        '本机媒体',
        '工作室背景.mp4 · 48 MiB · 封面已选择',
        button('导入壁纸', () => setOpen(true)),
      ),
      row(
        '减少动态效果',
        '动态壁纸使用静态封面。',
        h(antd.Switch, { checked: reduce, onChange: setReduce, 'aria-label': '减少动态效果' }),
      ),
    ),
    h(PreviewDialog, { kit, open, setOpen, phase, setPhase, reduce, setReduce, state }),
  );
}
function PreviewDialog({ kit, open, setOpen, phase, setPhase, reduce, setReduce, state }) {
  const { React, antd, button, note, PreviewBody } = kit;
  const h = React.createElement;
  return h(
    antd.Modal,
    {
      open,
      width: 640,
      title: '导入本机壁纸',
      onCancel: () => setOpen(false),
      footer: h(
        antd.Space,
        null,
        button('取消', () => {
          setPhase('ready');
          setOpen(false);
        }),
        button(
          phase === 'transferring' ? '停止传输' : '开始导入',
          () => setPhase(phase === 'transferring' ? 'ready' : 'transferring'),
          true,
        ),
      ),
    },
    h(
      PreviewBody,
      { state, empty: '请选择本机图片或视频' },
      h(
        'div',
        { className: 'q6-stack' },
        h(antd.Descriptions, {
          column: 1,
          size: 'small',
          items: [
            { key: 'file', label: '本机文件', children: '工作室背景.mp4' },
            { key: 'size', label: '大小', children: '48 MiB / 视频上限 100 MiB' },
            { key: 'poster', label: '静态封面', children: '已选择封面.png' },
          ],
        }),
        h('div', { className: 'q6-toolbar' }, button('重新选择媒体'), button('选择静态封面')),
        phase === 'transferring'
          ? h(antd.Progress, { percent: 42, status: 'active' })
          : note('分块传输，每块 1 MiB；全部校验后才可应用。'),
        h(
          antd.Checkbox,
          { checked: reduce, onChange: (event) => setReduce(event.target.checked) },
          '仅使用静态封面',
        ),
        note('不支持解码、摘要不符或取消时保留当前壁纸。此处不读取真实文件。'),
      ),
    ),
  );
}
