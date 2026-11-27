import { useState, type ReactNode } from 'react';
import { Badge, Button, Dropdown, Select, Space } from 'antd';
import { Plus, DotsThree } from '@phosphor-icons/react';
import { PARTNERS, SCREENS, STATES, type Screen, type ViewState } from './fixtures.js';
import { Conversation } from './Conversation.js';
import { Profile } from './Profile.js';
import { Catalog } from './Catalog.js';
import { CompanionAvatar } from './CompanionAvatar.js';
import { CreateDialog } from './CreateDialog.js';
import styles from './preview.module.css';

interface Props {
  query: URLSearchParams;
  render(slots: { sidebar: ReactNode; content: ReactNode; tools?: ReactNode }): ReactNode;
}
/** 所有交互仅改变当前预览内存，刷新回到确定样例。 */
export function Preview({ query, render }: Props) {
  const [screen, setScreen] = useState<Screen>(
    SCREENS.find((item) => item.value === query.get('screen'))?.value ?? 'main',
  );
  const [state, setState] = useState<ViewState>(
    STATES.find((item) => item.value === query.get('state'))?.value ?? 'ready',
  );
  const [create, setCreate] = useState<'partner' | 'group' | null>(null);
  const navigate = (next: Screen) => {
    setScreen(next);
    const url = new URL(location.href);
    url.searchParams.set('screen', next);
    history.replaceState(null, '', url);
  };
  const tools = (
    <Space size={6} className={styles.review ?? ''}>
      <span>本地样例</span>
      <Select
        size="small"
        aria-label="预览场景"
        value={screen}
        options={SCREENS}
        onChange={navigate}
      />
      <Select
        size="small"
        aria-label="预览状态"
        value={state}
        options={STATES}
        onChange={(value) => {
          setState(value);
          const url = new URL(location.href);
          url.searchParams.set('state', value);
          history.replaceState(null, '', url);
        }}
      />
      <Button
        size="small"
        onClick={() => {
          const url = new URL(location.href);
          url.searchParams.set('scheme', query.get('scheme') === 'dark' ? 'light' : 'dark');
          location.assign(url);
        }}
      >
        {query.get('scheme') === 'dark' ? '亮色' : '暗色'}
      </Button>
    </Space>
  );
  const sidebar = (
    <section className={styles.sidebar ?? ''} aria-label="伙伴">
      <div className={styles.sectionHeading ?? ''}>
        <span>伙伴</span>
        <Space size={0}>
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'partner', label: '新建伙伴' },
                { key: 'group', label: '新建群聊' },
                { key: 'import', label: '从本机导入' },
              ],
              onClick: ({ key }) =>
                key === 'import' ? navigate('import') : setCreate(key as 'partner' | 'group'),
            }}
          >
            <Button
              type="text"
              size="small"
              icon={<Plus size={16} />}
              aria-label="添加伙伴或群聊"
            />
          </Dropdown>
          <Button
            type="text"
            size="small"
            icon={<DotsThree size={18} />}
            aria-label="管理伙伴"
            onClick={() => navigate('roster')}
          />
        </Space>
      </div>
      {state === 'empty' ? (
        <Button type="text" block onClick={() => setCreate('partner')}>
          添加第一位伙伴
        </Button>
      ) : (
        <>
          {PARTNERS.map((partner, index) => (
            <Button
              type="text"
              key={partner.id}
              className={styles.partner ?? ''}
              data-selected={
                screen !== 'roster' && screen !== 'import' && screen !== 'group' && index === 0
              }
              onClick={() => navigate('main')}
            >
              <CompanionAvatar name={partner.name} size={40} />
              <span className={styles.partnerText ?? ''}>
                <strong>{partner.name}</strong>
                <small>{partner.preview}</small>
              </span>
              <span className={styles.partnerMeta ?? ''}>
                <small>{partner.time}</small>
                {partner.unread > 0 ? <Badge count={partner.unread} /> : null}
              </span>
            </Button>
          ))}
          <Button
            type="text"
            className={styles.partner ?? ''}
            data-selected={screen === 'group'}
            onClick={() => navigate('group')}
          >
            <CompanionAvatar name="交付讨论" size={40} group />
            <span className={styles.partnerText ?? ''}>
              <strong>交付讨论</strong>
              <small>你、文档助理、研究助理</small>
            </span>
          </Button>
        </>
      )}
    </section>
  );
  let content: ReactNode;
  if (screen === 'roster' || screen === 'import') {
    content = (
      <Catalog
        screen={screen}
        state={state}
        reset={() => setState('ready')}
        navigate={navigate}
        onCreate={() => setCreate('partner')}
      />
    );
  } else if (screen === 'main' || screen === 'group' || screen === 'direct') {
    content = (
      <Conversation
        key={`${screen}-${state}`}
        screen={screen}
        state={state}
        reset={() => setState('ready')}
        navigate={navigate}
      />
    );
  } else {
    content = (
      <Profile
        key={`${screen}-${state}`}
        screen={screen}
        state={state}
        reset={() => setState('ready')}
        navigate={navigate}
      />
    );
  }
  return render({
    sidebar,
    tools,
    content: (
      <div className={styles.root ?? ''}>
        {content}
        <CreateDialog
          kind={create}
          onClose={() => setCreate(null)}
          onCreated={() => {
            setState('ready');
            navigate(create === 'group' ? 'group' : 'main');
          }}
        />
      </div>
    ),
  });
}
