/**
 * **`/` 清单里一眼分得出三类：技能、专家、专家团。**
 *
 * 用户在这一列要回答的第一个问题不是"哪一位"，而是"这是哪一类"——三档选中之后
 * 发生的事完全不同：技能与专家卡往正文里插一段引用，召唤是真把一位专家带进这一轮，
 * 团队换掉的是这一轮的团章。
 *
 * 此前专家那一档走 `expertIdentityOf`，**每位一个角色图标**（望远镜、罗盘、锤子），
 * 于是一列五行五个图标，类别读不出来。现在图标按类固定，个体差异交给色调。
 *
 * 判据落在 `data-agent-icon` 这枚符号键上（`AgentIcon` 转出的结构标志），
 * 不去比对 SVG 路径——那才是表现层。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SlashPicker } from '@/features/conversation/ui/composer/SlashPicker.js';
import type { SlashPick, SlashPickKind } from '@/features/skill-catalog/model/slash-picker.js';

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
  it('技能、专家、专家团三类各一枚，且互不相同', () => {
    renderPicks([
      pick('skill', 'research'),
      pick('expert', 'engineer'),
      pick('team', 'software-company'),
    ]);

    const icons = ['research', 'engineer', 'software-company'].map((id) => iconOf(id));

    expect(new Set(icons).size).toBe(3);
    expect(icons).toEqual(['puzzle', 'bot', 'users-round']);
  });

  /**
   * **同一类的两档必须同形。** 专家有两个来路（工作区里的配置卡、召唤得动的专家包），
   * 团队同理；它们在用户眼里是同一种东西，两枚不同的图标只会让类别这一级失效。
   */
  it('专家的两档同形，专家团的两档同形', () => {
    renderPicks([
      pick('expert', 'engineer'),
      pick('summon-expert', 'gpt-researcher'),
      pick('team', 'software-company'),
      pick('summon-team', 'gpt-researcher-team'),
    ]);

    expect(iconOf('engineer')).toBe(iconOf('gpt-researcher'));
    expect(iconOf('software-company')).toBe(iconOf('gpt-researcher-team'));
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

  /** 命令不属于那三类：它是唯一"敲下去会执行"的一档，图标另给一枚。 */
  it('命令与三类资产都不同形', () => {
    renderPicks([pick('command', 'deploy'), pick('skill', 'research'), pick('expert', 'engineer')]);

    expect(iconOf('deploy')).toBe('terminal');
    expect(iconOf('deploy')).not.toBe(iconOf('research'));
    expect(iconOf('deploy')).not.toBe(iconOf('engineer'));
  });
});
