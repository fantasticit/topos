/** 仅供离线 gallery；控件从预览承载器注入，不调用真实服务。 */
const TITLE = '伙伴',
  DESCRIPTION = '从伙伴集合导入本机角色包',
  PLACEMENT = 'conversation';
export function createPreview(kit) {
  const { React, antd } = kit;
  const h = React.createElement;
  return {
    title: TITLE,
    description: DESCRIPTION,
    placement: PLACEMENT,
    sidebar: h(
      'section',
      { className: 'q6-sidebar' },
      h('h2', null, '伙伴'),
      h(antd.Button, { type: 'text', block: true, 'aria-current': 'page' }, '资料协作者'),
    ),
    Component: (props) => kit.React.createElement(Preview, { ...props, kit }),
  };
}
function Preview({ state, kit }) {
  const { React, antd, button } = kit;
  const h = React.createElement;
  const [open, setOpen] = React.useState(true);
  const [target, setTarget] = React.useState('review');
  const [checked, setChecked] = React.useState(false);
  return h(
    'div',
    { className: 'q6-conversation' },
    h(
      'header',
      { className: 'q6-toolbar' },
      h('h1', { className: 'q6-title' }, '资料协作者'),
      button('导入伙伴包', () => setOpen(true)),
    ),
    h(
      'article',
      null,
      h('strong', null, '资料协作者'),
      h('p', null, '可以先确认资料范围，再开始当前工作区的任务。'),
    ),
    h(
      'article',
      null,
      h(antd.Input.TextArea, {
        'aria-label': '发送给伙伴的消息',
        placeholder: '描述需要协助的工作',
        rows: 3,
      }),
      button('发送'),
    ),
    h(PreviewDialog, { kit, open, setOpen, target, setTarget, checked, setChecked, state }),
  );
}
function PreviewDialog({ kit, open, setOpen, target, setTarget, checked, setChecked, state }) {
  const { React, antd, button, note, table, PreviewBody } = kit;
  const h = React.createElement;
  return h(
    antd.Modal,
    {
      open,
      width: 680,
      title: '导入本机伙伴包',
      onCancel: () => setOpen(false),
      footer: h(
        antd.Space,
        null,
        button('取消', () => setOpen(false)),
        h(
          antd.Button,
          { type: 'primary', disabled: !checked, onClick: () => setOpen(false) },
          '导入独立副本',
        ),
      ),
    },
    h(
      PreviewBody,
      { state, empty: '尚未选择本机角色包' },
      h(
        'div',
        { className: 'q6-stack' },
        h(antd.Descriptions, {
          column: 2,
          items: [
            { key: 'name', label: '名称', children: '资料协作者' },
            { key: 'source', label: '来源', children: '本机角色包' },
            { key: 'license', label: '许可', children: '允许本机使用（样例）' },
            { key: 'version', label: '格式', children: '版本化角色资料' },
          ],
        }),
        table(
          ['内容', '数量', '处理'],
          [
            ['角色定义', '1', '新建独立身份'],
            ['技能快照', '2', '固定副本'],
            ['知识资料', '3', '复制所选文件'],
            ['例行任务', '1', '导入但默认停用'],
          ],
        ),
        h(antd.Select, {
          'aria-label': '伙伴归属工作区',
          value: target,
          onChange: setTarget,
          options: [
            { value: 'review', label: '产品研发' },
            { value: 'files', label: '资料工作区' },
          ],
        }),
        h(
          antd.Checkbox,
          { checked, onChange: (event) => setChecked(event.target.checked) },
          '已确认许可、内容与目标工作区',
        ),
        note('不继承原执行权限、凭据或启用中的日程；不会自动发送消息。'),
      ),
    ),
  );
}
