import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { useRuntimeContext } from '@/app/RuntimeProvider';
import { FileLibraryScreen } from '@/features/files/library/FileLibraryScreen';

/** 文件库：按会话分组管理上传文件；上传目标是当前激活会话。 */
export function FilesPage() {
  const { state, sessions, sessionSummaries, createSessionResult } = useRuntimeContext();
  const sessionTitles = useMemo(() => {
    const titles: Record<string, string> = {};
    Object.values(sessionSummaries).forEach((session) => {
      titles[session.sessionId] = session.title;
    });
    sessions.forEach((session) => {
      titles[session.sessionId] = session.title;
    });
    return titles;
  }, [sessionSummaries, sessions]);
  const sessionOptions = useMemo(() => Object.entries(sessionTitles)
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => left.label.localeCompare(right.label, 'zh-CN')), [sessionTitles]);

  return <WorkbenchLayout title="" titleAs="div" actions={
    <Link className="wb-route-button" to="/"><Plus size={15} aria-hidden="true" />新建任务</Link>
  }>
    <FileLibraryScreen sessionTitles={sessionTitles} sessionOptions={sessionOptions}
      activeSessionId={state.activeSessionId ?? ''} onCreateSession={createSessionResult} />
  </WorkbenchLayout>;
}
