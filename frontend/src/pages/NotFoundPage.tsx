import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/useAuth';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';

/** 404：在工作台外壳内提供回工作台与新建会话两个入口；不硬跳转、不使用 alert。 */
export function NotFoundPage() {
  const navigate = useNavigate();
  const { status } = useAuth();

  const startNewSession = () => {
    if (status === 'authenticated') navigate('/');
    else navigate(`/login?next=${encodeURIComponent('/')}`);
  };

  return <WorkbenchLayout title="页面不存在">
    <section className="wb-route-state wb-route-not-found" aria-label="页面不存在">
      <p className="eyebrow">404</p>
      <p>链接可能已经失效，或者地址输入有误。</p>
      <div className="wb-route-actions">
        <button type="button" className="wb-route-button" onClick={() => navigate('/')}>回工作台</button>
        <button type="button" className="wb-route-button wb-route-button-primary" onClick={startNewSession}>新建会话</button>
      </div>
    </section>
  </WorkbenchLayout>;
}
