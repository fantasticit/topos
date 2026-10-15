/** 专家、召唤得动的一组与命令使用稳定且可区分的类别图标。 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SlashPicker } from '@/features/conversation/ui/composer/SlashPicker.js';
import type { SlashPick, SlashPickKind } from '@/features/launchpad/model/slash-picker.js';

afterEach(cleanup);

function pick(kind: SlashPickKind, id: string): SlashPick {
  return { kind, id, title: id, summary: '' };
}

function iconOf(id: string): string | null {
  return (
    document
      .querySelector(`[data-asset-id="${id}"] [data-agent-icon]`)
      ?.getAttribute('data-agent-icon') ?? null
  );
}

function renderPicks(items: readonly SlashPick[]) {
  return render(
    <SlashPicker items={items} active={0} onHover={() => undefined} onPick={() => undefined} />,
  );
}

describe('斜杠清单的类别图标', () => {
  /**
   * **同一类的两档必须同形。** 专家有两个来路（工作区里的配置卡、召唤得动的专家包），
   * 它们在用户眼里是同一种东西，两枚不同的图标只会让类别这一级失效；召唤得动的一组另有一枚。
   */
  it('专家的两档同形，一组与专家不同形', () => {
    renderPicks([
      pick('expert', 'engineer'),
      pick('summon-expert', 'gpt-researcher'),
      pick('summon-group', 'research-group'),
    ]);

    expect(iconOf('engineer')).toBe(iconOf('gpt-researcher'));
    expect(iconOf('research-group')).toBe('users-round');
    expect(iconOf('research-group')).not.toBe(iconOf('engineer'));
  });

  /**
   * **一位内置专家的图标不再随他是谁而变**：角色图标在转录里仍然照旧（那里要认的
   * 正是"派出去的是哪一位"），这份清单要认的是类别。
   */
  it('几位内置专家在这一列里同形——个体差异交给色调，不占图标这一级', () => {
    renderPicks([
      pick('expert', 'engineer'),
      pick('expert', 'researcher'),
      pick('expert', 'product-director'),
    ]);

    const icons = ['engineer', 'researcher', 'product-director'].map((id) => iconOf(id));

    expect(new Set(icons)).toEqual(new Set(['bot']));
  });

  /** 命令会立即执行，因此与可选择的资产使用不同图标。 */
  it('命令与资产不同形', () => {
    renderPicks([pick('command', 'deploy'), pick('expert', 'engineer')]);

    expect(iconOf('deploy')).toBe('terminal');
    expect(iconOf('deploy')).not.toBe(iconOf('engineer'));
  });
});
