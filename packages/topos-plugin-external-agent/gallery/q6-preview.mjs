/** 仅供离线 gallery；控件从预览承载器注入，不调用真实服务。 */
const TITLE = '智能体',
  DESCRIPTION = '运行入口的本机扩展包',
  PLACEMENT = 'collection';
export function createPreview(kit) {
  return {
    title: TITLE,
    navigationTitle: TITLE,
    description: DESCRIPTION,
    placement: PLACEMENT,
    Component: (props) => kit.React.createElement(Preview, { ...props, kit }),
  };
}
function Preview({ state, kit }) {
  const { React, antd, button, note, table, PreviewBody } = kit;
  const h = React.createElement;
  const [open, setOpen] = React.useState(false);
  const [scope, setScope] = React.useState('workspace');
  const [consent, setConsent] = React.useState(false);
  return h(
    'div',
    { className: 'q6-stack' },
    h(antd.Tabs, {
      defaultActiveKey: 'runtime',
      items: [
        { key: 'definitions', label: 'Agent', disabled: true },
        { key: 'groups', label: 'Agent 小队', disabled: true },
        {
          key: 'runtime',
          label: 'Agent 运行时',
          children: h(
            'div',
            { className: 'q6-split' },
            h(antd.Menu, {
              selectedKeys: ['pi'],
              items: [
                { key: 'pi', label: 'Pi' },
                { key: 'codex', label: 'Codex' },
              ],
            }),
            h(
              'div',
              { className: 'q6-stack' },
              h('h2', { className: 'q6-title' }, 'Pi · 扩展包'),
              h(
                'div',
                { className: 'q6-toolbar' },
                h(antd.Select, {
                  'aria-label': '扩展包作用域',
                  value: scope,
                  onChange: setScope,
                  options: [
                    { value: 'workspace', label: '当前工作区' },
                    { value: 'user', label: '当前用户' },
                  ],
                }),
                button('添加本机包', () => setOpen(true), true),
              ),
              h(
                PreviewBody,
                { state, empty: '此运行入口尚未添加扩展包' },
                table(
                  ['扩展包', '版本', '资源', '范围'],
                  [
                    [
                      '本机检查集',
                      '1.0.0',
                      '2 个提示 / 1 个工具',
                      scope === 'workspace' ? '当前工作区' : '当前用户',
                    ],
                    ['输出格式集', '1.1.0', '3 个模板', '当前用户'],
                  ],
                ),
                button('检查包详情', () => setOpen(true)),
              ),
              note('包由该运行入口管理，不属于 梅莉插件安装目录。'),
            ),
          ),
        },
      ],
    }),
    h(PreviewDialog, { kit, open, setOpen, scope, consent, setConsent }),
  );
}
function PreviewDialog({ kit, open, setOpen, scope, consent, setConsent }) {
  const { React, antd, button, note, table } = kit;
  const h = React.createElement;
  return h(
    antd.Modal,
    {
      open,
      title: '核对运行入口扩展包',
      width: 650,
      onCancel: () => setOpen(false),
      footer: h(
        antd.Space,
        null,
        button('取消', () => setOpen(false)),
        h(
          antd.Button,
          { type: 'primary', disabled: !consent, onClick: () => setOpen(false) },
          '授权并安装',
        ),
      ),
    },
    h(
      'div',
      { className: 'q6-stack' },
      table(
        ['检查项', '结果'],
        [
          ['来源', '明确选择的本机目录'],
          ['作用域', scope === 'workspace' ? '当前工作区' : '当前用户'],
          ['资源', '2 个提示、1 个工具'],
          ['执行影响', '需由入口提供方执行安装操作'],
        ],
      ),
      h(
        antd.Checkbox,
        { checked: consent, onChange: (event) => setConsent(event.target.checked) },
        '仅授权本次安装所需操作',
      ),
      note('运行占用时等待；不透传任意命令，不继承任务执行授权。'),
    ),
  );
}
