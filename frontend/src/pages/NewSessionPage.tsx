import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRuntimeContext } from '@/app/RuntimeProvider';
import { FullScreenLoading } from '@/components/layout/RouteState';

/** 内部入口：创建成功后替换到 /c/:id；失败留在本页显示原因与重试。 */
export function NewSessionPage() {
  const { createSessionResult } = useRuntimeContext();
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState(0);
  const [creating, setCreating] = useState(true);
  const [error, setError] = useState<string>();
  const startedAttempt = useRef(-1);

  useEffect(() => {
    // StrictMode 下 effect 会重放；同一 attempt 只发起一次创建，避免服务端产生孤儿会话。
    if (startedAttempt.current === attempt) return;
    startedAttempt.current = attempt;
    setCreating(true);
    setError(undefined);
    void createSessionResult().then((result) => {
      if (result.ok && result.sessionId) {
        navigate(`/c/${result.sessionId}`, { replace: true });
        return;
      }
      setError(result.message ?? '无法创建新对话，请稍后重试。');
      setCreating(false);
    });
  }, [attempt, createSessionResult, navigate]);

  if (creating) return <FullScreenLoading label="正在新建会话…" />;

  return <main className="wb-route-state wb-route-not-found">
    <p className="eyebrow">新建会话</p>
    <h1>无法新建会话</h1>
    <p>{error}</p>
    <div className="wb-route-actions">
      <button type="button" className="wb-route-button wb-route-button-primary" onClick={() => setAttempt((value) => value + 1)}>重试</button>
      <button type="button" className="wb-route-button" onClick={() => navigate('/', { replace: true })}>回工作台</button>
    </div>
  </main>;
}
