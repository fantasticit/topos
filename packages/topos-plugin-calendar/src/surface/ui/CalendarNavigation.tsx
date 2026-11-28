import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { Button } from '@topos/ui/controls.js';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import type { RefObject } from 'react';
import { dayDate, localDay, moveMonth } from '../model/calendar.js';
import styles from './calendar.module.css';
export function CalendarNavigation({
  day,
  daily,
  heading,
  onDay,
  onBack,
}: {
  day: string;
  daily: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
  onDay: (day: string) => void;
  onBack: () => void;
}) {
  return (
    <div className={styles.monthNav ?? ''} data-daily={daily}>
      {daily ? (
        <BackButton size="small" onClick={onBack}>
          返回月历
        </BackButton>
      ) : null}
      <h2 data-daily={daily} ref={heading} tabIndex={-1} aria-live="polite">
        {dayDate(day).toLocaleDateString(
          'zh-CN',
          daily
            ? { month: 'long', day: 'numeric', weekday: 'long' }
            : { year: 'numeric', month: 'long' },
        )}
      </h2>
      <div className={styles.navSteps} role="group" aria-label={daily ? '日期切换' : '月份切换'}>
        <Button
          type="text"
          size="small"
          aria-label={daily ? '前一天' : '上一月'}
          icon={<CaretLeft size={16} />}
          onClick={() => onDay(daily ? adjacentDay(day, -1) : moveMonth(day, -1))}
        />
        <Button
          type="text"
          size="small"
          aria-label={daily ? '后一天' : '下一月'}
          icon={<CaretRight size={16} />}
          onClick={() => onDay(daily ? adjacentDay(day, 1) : moveMonth(day, 1))}
        />
        <Button size="small" onClick={() => onDay(localDay(new Date()))}>
          回到今天
        </Button>
      </div>
    </div>
  );
}
function adjacentDay(day: string, delta: number) {
  const date = dayDate(day);
  date.setDate(date.getDate() + delta);
  return localDay(date);
}
