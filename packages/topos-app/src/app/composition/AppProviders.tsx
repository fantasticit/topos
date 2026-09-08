import { desktopOpenerOf, openExternalLink } from '@/platform/desktop/open-link.js';
import type { AvatarRef, AvatarSource } from '@/shared/lib/avatar-source.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { AgentAvatarProvider } from '@/shared/ui/AgentAvatar.js';
import { ExternalLinkProvider } from '@/shared/ui/ExternalLinkProvider.js';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useMemo, type ReactNode } from 'react';
import { SkillAvatarProvider } from '@/features/skill-catalog/index.js';
import type { SkillAvatarSource } from '@/features/skill-catalog/model/index.js';
export function AppProviders(props: {
  readonly scheme: 'light' | 'dark';
  readonly typeSize: number;
  readonly wallpaper: boolean;
  readonly surface: Parameters<typeof antdTheme>[3];
  readonly avatarSource: AvatarSource | undefined;
  readonly skillAvatarSource?: SkillAvatarSource | undefined;
  readonly avatars: ReadonlyMap<string, AvatarRef>;
  readonly children: ReactNode;
}) {
  const openLink = useMemo(
    () =>
      desktopOpenerOf(window) === undefined
        ? undefined
        : (href: string) => {
            void openExternalLink(window, href);
          },
    [],
  );
  return (
    <ExternalLinkProvider open={openLink}>
      <ConfigProvider
        locale={zhCN}
        theme={antdTheme(props.scheme, props.typeSize, props.wallpaper, props.surface)}
        button={{ autoInsertSpace: false }}
      >
        <AgentAvatarProvider source={props.avatarSource} avatars={props.avatars}>
          <SkillAvatarProvider source={props.skillAvatarSource}>
            {props.children}
          </SkillAvatarProvider>
        </AgentAvatarProvider>
      </ConfigProvider>
    </ExternalLinkProvider>
  );
}
