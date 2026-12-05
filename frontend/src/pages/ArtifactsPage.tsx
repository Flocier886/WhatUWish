import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { useRuntimeContext } from '@/app/RuntimeProvider';
import { ArtifactLibraryScreen } from '@/features/artifacts/library/ArtifactLibraryScreen';

/** 产物库：跨会话列表与常驻预览；筛选写入 URL，刷新/后退可恢复。 */
export function ArtifactsPage() {
  const { sessions, sessionSummaries } = useRuntimeContext();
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

  return <WorkbenchLayout title="产物库" subtitle="跨会话找回报告、表格、图片与网页。" titleAs="div" actions={
    <Link className="wb-route-button" to="/"><Plus size={15} aria-hidden="true" />新建任务</Link>
  }>
    <ArtifactLibraryScreen sessionTitles={sessionTitles} sessionOptions={sessionOptions} />
  </WorkbenchLayout>;
}
