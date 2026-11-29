import { useEffect } from 'react';
import { useRuntimeContext } from './RuntimeProvider';

/**
 * 路由适配层：URL 中的 sessionId 是唯一入口，只在 id 不同时通知 Provider。
 * 本组件不负责导航，导航由页面与侧栏发起。
 */
export function SessionRouteSync({ sessionId }: { sessionId: string }) {
  const { state, selectSession } = useRuntimeContext();

  useEffect(() => {
    if (sessionId && state.activeSessionId !== sessionId) void selectSession(sessionId);
  }, [sessionId, state.activeSessionId, selectSession]);

  return null;
}
