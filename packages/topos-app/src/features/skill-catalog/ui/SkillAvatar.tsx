import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import { toneOfName } from '@/shared/lib/agent-identity.js';
import type { SkillAvatarRef, SkillAvatarSource } from '../model/skill-avatar.js';
import { loadSkillAvatar } from '../model/skill-avatar.js';
import styles from './skill-cards.module.css';

const AvatarSourceContext = createContext<SkillAvatarSource | undefined>(undefined);

export function SkillAvatarProvider(props: {
  source?: SkillAvatarSource | undefined;
  children: ReactNode;
}) {
  return (
    <AvatarSourceContext.Provider value={props.source}>
      {props.children}
    </AvatarSourceContext.Provider>
  );
}

export function SkillAvatar(props: {
  size?: number;
  name: string;
  identity: string;
  avatar?: SkillAvatarRef | undefined;
}) {
  const source = useContext(AvatarSourceContext);
  const key = JSON.stringify(props.avatar);
  const [loaded, setLoaded] = useState<{
    source: SkillAvatarSource;
    key: string | undefined;
    url: string | null;
  }>();
  useEffect(() => {
    let active = true;
    if (source !== undefined && key !== undefined) {
      const ref = JSON.parse(key) as SkillAvatarRef;
      void loadSkillAvatar(source, ref).then((url) => {
        if (active) {
          setLoaded({ source, key, url });
        }
      });
    }
    return () => {
      active = false;
    };
  }, [source, key]);
  const url =
    source !== undefined && loaded?.source === source && loaded?.key === key
      ? loaded?.url
      : undefined;
  return (
    <span
      className={styles.avatar}
      style={
        props.size === undefined
          ? undefined
          : {
              width: props.size,
              height: props.size,
              flexBasis: props.size,
              fontSize: props.size / 2,
            }
      }
      data-tone={toneOfName(props.identity)}
      aria-hidden="true"
      data-skill-avatar={url ? 'image' : 'fallback'}
    >
      {url ? (
        <img src={url} alt="" onError={() => source && setLoaded({ source, key, url: null })} />
      ) : (
        <span>{Array.from(props.name.trim())[0]?.toLocaleUpperCase() ?? '?'}</span>
      )}
    </span>
  );
}
