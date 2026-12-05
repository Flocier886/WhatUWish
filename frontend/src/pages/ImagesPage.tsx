import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageSquare } from 'lucide-react';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { useRuntimeConsole } from '@/app/useRuntimeConsole';
import { ImageGenerationWorkbench } from '@/features/image-generation-workbench/ImageGenerationWorkbench';

/** 图片生成独立路由：绑定当前会话，组件 props 保持不变；新建失败在本页给出原因与重试。 */
export function ImagesPage() {
  const { state, createSessionResult } = useRuntimeConsole();
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string>();
  const conversationHref = state.activeSessionId ? `/c/${state.activeSessionId}` : '/';

  const createSession = async () => {
    setCreating(true);
    setCreateError(undefined);
    try {
      const result = await createSessionResult();
      if (!result.ok) setCreateError(result.message ?? '无法创建新对话，请稍后重试。');
    } finally {
      setCreating(false);
    }
  };

  return <WorkbenchLayout title="图片生成" subtitle={state.activeSessionId ? undefined : '尚未选择会话'} titleAs="div" actions={
    <Link className="wb-icon-button" to={conversationHref} aria-label="返回对话" title="返回对话"><MessageSquare size={17} /></Link>
  }>
    <div className="wb-image-stage">
      {createError && <p className="wb-inline-alert" role="alert">
        <span>{createError}</span>
        <button type="button" onClick={() => { void createSession(); }} disabled={creating}>{creating ? '正在新建…' : '重试'}</button>
      </p>}
      <div className="wb-image-stage-body">
        <ImageGenerationWorkbench sessionId={state.activeSessionId} onCreateSession={() => { void createSession(); }} />
      </div>
    </div>
  </WorkbenchLayout>;
}
