import type { ComponentProps } from 'react';
import { SkillPicker as BaseSkillPicker } from '@topos/ui/features/skill-catalog/ui/SkillPicker.js';
import { SkillAvatar } from './SkillAvatar.js';

export function SkillPicker(props: ComponentProps<typeof BaseSkillPicker>) {
  return (
    <BaseSkillPicker
      {...props}
      renderAvatar={(skill) =>
        skill.kind === 'skill' ? (
          <SkillAvatar
            name={skill.displayName ?? skill.id}
            identity={skill.id}
            avatar={skill.skillAvatar}
            size={28}
          />
        ) : undefined
      }
    />
  );
}
