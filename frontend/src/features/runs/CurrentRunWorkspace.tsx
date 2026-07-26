import { useEffect, useMemo, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { useRuntimeConsole } from '@/app/useRuntimeConsole';
import { EmptyState } from '@/components/shared/EmptyState';
import { FinalResultPanel } from './FinalResultPanel';
import { RunOverview } from './RunOverview';
import { RunTimeline } from '@/features/timeline/RunTimeline';

export function CurrentRunWorkspace({ onEventSelected }: { onEventSelected(eventId?: string): void }) {
  const { activeRun, activeEvents, state } = useRuntimeConsole();
  const [selectedEventId, setSelectedEventId] = useState<string>();
  useEffect(() => { setSelectedEventId(undefined); onEventSelected(undefined); }, [activeRun?.runId, onEventSelected]);
  const artifacts = useMemo<ArtifactReference[]>(() => activeEvents.filter((event) => event.eventType === 'ARTIFACT_CREATED').map((event) => state.artifactsById[(event.payload as ArtifactReference).artifactId]).filter((artifact): artifact is ArtifactReference => Boolean(artifact)), [activeEvents, state.artifactsById]);
  const chooseEvent = (eventId: string) => { setSelectedEventId(eventId); onEventSelected(eventId); };
  return <div className="current-run-workspace"><RunOverview run={activeRun} eventCount={activeEvents.length} />{!activeRun ? <EmptyState title="准备发起任务" description="选择一个 ReAct Agent，描述要完成的工作，运行过程会显示在此处。" /> : <><RunTimeline events={activeEvents} selectedEventId={selectedEventId} onSelect={chooseEvent} /><FinalResultPanel run={activeRun} artifacts={artifacts} /></>}</div>;
}
