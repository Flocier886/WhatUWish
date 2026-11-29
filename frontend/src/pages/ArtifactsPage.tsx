import { Link } from 'react-router-dom';
import { Library } from 'lucide-react';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { EmptyState } from '@/components/shared/EmptyState';

/** 产物库入口：本轮只提供可深链的空态，完整列表由后续任务实现。 */
export function ArtifactsPage() {
  return <WorkbenchLayout title="产物库" subtitle="Agent 生成的可交付文件" actions={
    <Link className="wb-icon-button" to="/" aria-label="回到工作台" title="回到工作台"><Library size={17} /></Link>
  }>
    <div className="wb-route-scroll">
      <EmptyState
        title="还没有可浏览的产物"
        description="完成一次 Agent 运行后，生成的报告、表格、图片与网页会按会话汇总到这里。"
        action={<Link className="wb-route-button" to="/">回工作台</Link>}
      />
    </div>
  </WorkbenchLayout>;
}
