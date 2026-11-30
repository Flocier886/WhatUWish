import { Navigate } from 'react-router-dom';

/** 旧入口兼容：新对话统一回到首页输入区，发送前不创建任何服务端会话。 */
export function NewSessionPage() {
  return <Navigate to="/" replace />;
}
