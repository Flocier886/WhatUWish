import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { RuntimeEvent } from '@/domain/runtime/types';
import { presentEvent } from './event-presentation';

export function TimelineEventItem({ event, selected, onSelect }: { event: RuntimeEvent; selected: boolean; onSelect(eventId: string): void }) {
  const [open, setOpen] = useState(false);
  const presentation = presentEvent(event);
  const Icon = presentation.icon;
  return <Collapsible.Root open={open} onOpenChange={setOpen} className={`timeline-event ${presentation.tone} ${selected ? 'timeline-event-selected' : ''}`}>
    <div className="timeline-event-main"><button type="button" className="timeline-select" onClick={() => onSelect(event.eventId)} aria-pressed={selected}><span className="timeline-icon"><Icon size={16} /></span><span className="timeline-copy"><small>#{event.sequence} · {presentation.label}</small><strong>{presentation.summary}</strong></span></button><Collapsible.Trigger className="icon-button" aria-label="展开事件详情" title="展开事件详情"><ChevronDown className={open ? 'chevron-open' : ''} size={16} /></Collapsible.Trigger></div>
    <Collapsible.Content className="timeline-inline-detail"><p>{presentation.summary}</p><code>{event.eventId}</code></Collapsible.Content>
  </Collapsible.Root>;
}
