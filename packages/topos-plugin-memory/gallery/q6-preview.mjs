/** 仅供离线 gallery；控件从预览承载器注入，不调用真实服务。 */
const TITLE = '个性化',
  DESCRIPTION = '按运行入口管理记忆与上下文',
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
  const [open, setOpen] = React.useState(false);
  const [scope, setScope] = React.useState('current');
  return h(
    PreviewBody,
    { state },
    h(
      'div',
      { className: 'q6-stack' },
      group(
        '记忆',
        row(
          '默认对话入口',
          '保存经确认的长期偏好；设置对新会话生效。',
          h(antd.Switch, { defaultChecked: true, 'aria-label': '默认入口记忆' }),
        ),
        row(
          '外部运行入口',
          '由该入口管理记忆资料，不能沿用其他入口授权。',
          button('查看范围', () => setOpen(true)),
        ),
        row(
          '重置长期记忆',
          '不会删除原会话记录；重置后不能撤销。',
          button('核对重置范围', () => setOpen(true)),
        ),
      ),
      group(
        '上下文压缩',
        row(
          '默认对话入口',
          '由上下文能力管理，达到阈值后整理历史。',
          h(antd.Switch, { defaultChecked: true, 'aria-label': '默认入口压缩' }),
        ),
        row(
          '外部运行入口',
          '此入口尚未提供可调整的压缩设置。',
          h(antd.Button, { disabled: true }, '暂不支持'),
        ),
      ),
      h(PreviewDialog, { kit, open, setOpen, scope, setScope }),
    ),
  );
}
function PreviewDialog({ kit, open, setOpen, scope, setScope }) {
  const { React, antd, button, note } = kit;
  const h = React.createElement;
  return h(
    antd.Modal,
    {
      open,
      title: '核对记忆重置范围',
      onCancel: () => setOpen(false),
      footer: h(
        antd.Space,
        null,
        button('取消', () => setOpen(false)),
        h(antd.Button, { danger: true, onClick: () => setOpen(false) }, '重置所选记忆'),
      ),
    },
    h(
      'div',
      { className: 'q6-stack' },
      h(antd.Radio.Group, {
        value: scope,
        onChange: (event) => setScope(event.target.value),
        options: [
          { label: '当前工作区的长期记忆', value: 'current' },
          { label: '当前用户的长期记忆', value: 'user' },
        ],
      }),
      note('不会影响其他用户、其他入口或现有对话文件。此处只预览，不删除真实数据。', 'warning'),
    ),
  );
}
