/** 仅供离线 gallery；控件从预览承载器注入，不调用真实服务。 */
const TITLE = '模型来源',
  DESCRIPTION = '用户已安装的本机推理服务',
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
  const { React, antd, button, row, group, PreviewBody } = kit;
  const h = React.createElement;
  const [pulling, setPulling] = React.useState(false);
  const [model, setModel] = React.useState('本机文本模型');
  const [open, setOpen] = React.useState(false);
  return h(
    'div',
    { className: 'q6-split' },
    h(
      'aside',
      null,
      h(antd.Menu, {
        selectedKeys: ['local'],
        items: [
          { key: 'local', label: 'Ollama' },
          { key: 'custom', label: '自定义来源' },
        ],
      }),
    ),
    h(
      'div',
      { className: 'q6-stack' },
      h(
        'div',
        { className: 'q6-toolbar' },
        h('h2', { className: 'q6-title' }, 'Ollama'),
        h(antd.Tag, null, state === 'disconnected' ? '未连接' : '本机服务 · 样例'),
      ),
      h(ConnectionSettings, { kit }),
      h(
        PreviewBody,
        { state, empty: '尚未添加本机模型' },
        group(
          '已安装模型',
          row(
            '本机文本模型',
            '4.2 GiB · 可用；示例数据。',
            h(
              antd.Space,
              null,
              button('收藏'),
              button('移除', () => setOpen(true)),
            ),
          ),
          row(
            '本机轻量模型',
            '1.8 GiB · 当前使用中；示例数据。',
            h(antd.Button, { disabled: true }, '正在使用'),
          ),
        ),
        group(
          '拉取模型',
          row(
            '模型名称',
            '将由你已安装的本机服务获取模型。',
            h(antd.Input, {
              'aria-label': '拉取模型名称',
              value: model,
              onChange: (event) => setModel(event.target.value),
            }),
          ),
          pulling
            ? h(
                'div',
                null,
                h(antd.Progress, { percent: 38, status: 'active' }),
                button('取消拉取', () => setPulling(false)),
              )
            : button('拉取模型', () => setPulling(true), true),
        ),
        group(
          '模型收藏',
          row(
            '本机文本模型',
            '来源：Ollama；收藏绑定具体来源，不自动切换。',
            h(antd.Switch, { defaultChecked: true, 'aria-label': '收藏本机文本模型' }),
          ),
          row(
            '参数偏好',
            '仅保存当前模型支持的参数。',
            h(antd.InputNumber, {
              'aria-label': '温度',
              min: 0,
              max: 2,
              step: 0.1,
              defaultValue: 0.7,
            }),
          ),
        ),
      ),
    ),
    h(PreviewDialog, { kit, open, setOpen }),
  );
}
function PreviewDialog({ kit, open, setOpen }) {
  const { React, antd, button } = kit;
  const h = React.createElement;
  return h(
    antd.Modal,
    {
      open,
      title: '移除本机模型？',
      onCancel: () => setOpen(false),
      footer: h(
        antd.Space,
        null,
        button('取消', () => setOpen(false)),
        h(antd.Button, { danger: true, onClick: () => setOpen(false) }, '确认操作'),
      ),
    },
    '影响当前电脑上的模型文件；正在使用时不能移除。此预览不删除真实文件。',
  );
}

function ConnectionSettings({ kit }) {
  const { React, antd, row, group, button } = kit;
  const h = React.createElement;
  return group(
    '连接',
    row(
      '服务地址',
      '仅连接当前电脑上的已安装服务。',
      h(antd.Input, { 'aria-label': '本机服务地址', defaultValue: 'http://127.0.0.1:11434' }),
    ),
    row('服务状态', '配置与连通性分开显示，不自动安装运行时。', button('检查连接')),
  );
}
