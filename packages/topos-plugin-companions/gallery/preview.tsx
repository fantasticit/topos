import { useState, type ReactNode } from 'react';
import { Button, Select, Space } from 'antd';
import { SCREENS, STATES, type Screen, type ViewState } from './fixtures.js';
import { Conversation } from './Conversation.js';
import { Profile } from './Profile.js';
import { Catalog } from './Catalog.js';
import { CompanionAvatar } from './CompanionAvatar.js';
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
    <section className={styles.sidebar ?? ''} aria-label="梅莉">
      <Button type="text" onClick={() => navigate('main')}>
        <CompanionAvatar name="梅莉" size={40} />
        梅莉
      </Button>
      <Button type="text" onClick={() => navigate('roster')}>
        专家
      </Button>
    </section>
  );
  let content: ReactNode;
  if (screen === 'roster' || screen === 'import') {
    content = (
      <Catalog screen={screen} state={state} reset={() => setState('ready')} navigate={navigate} />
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
    content: <div className={styles.root ?? ''}>{content}</div>,
  });
}
