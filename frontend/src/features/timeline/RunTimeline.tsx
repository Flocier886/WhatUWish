import { ListTree } from 'lucide-react';
import type { RuntimeEvent } from '@/domain/runtime/types';
import { EmptyState } from '@/components/shared/EmptyState';
import { TimelineEventItem } from './TimelineEventItem';

export function RunTimeline({ events, selectedEventId, onSelect }: { events: RuntimeEvent[]; selectedEventId?: string; onSelect(eventId: string): void }) {
  return <section className="run-timeline" aria-label="运行时间线"><div className="panel-heading"><div><span className="eyebrow"><ListTree size={13} /> EVENT TIMELINE</span><h2>执行过程</h2></div><span className="event-count">{events.length} events</span></div>{events.length === 0 ? <EmptyState title="尚未收到运行事件" description="任务开始后，模型、工具和最终结果会按稳定顺序出现。" /> : <div className="timeline-list">{events.map((event) => <TimelineEventItem key={event.eventId} event={event} selected={event.eventId === selectedEventId} onSelect={onSelect} />)}</div>}</section>;
}
