import { Route, Routes } from 'react-router-dom';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { ProtectedWorkspace } from './ProtectedWorkspace';
import { HomePage } from '@/pages/HomePage';
import { ChatPage } from '@/pages/ChatPage';
import { LoginPage } from '@/pages/LoginPage';
import { ArtifactsPage } from '@/pages/ArtifactsPage';
import { FilesPage } from '@/pages/FilesPage';
import { ImagesPage } from '@/pages/ImagesPage';
import { ArchivePage } from '@/pages/ArchivePage';
import { NewSessionPage } from '@/pages/NewSessionPage';
import { NotFoundPage } from '@/pages/NotFoundPage';

/** 路由表：登录页公开；工作台、会话、产物、图片与内部新建会话都受守卫保护。 */
export function App({ dataSource }: { dataSource?: RuntimeDataSource } = {}) {
  return <Routes>
    <Route path="/login" element={<LoginPage />} />
    <Route element={<ProtectedWorkspace dataSource={dataSource} />}>
      <Route path="/" element={<HomePage />} />
      <Route path="/c/:sessionId" element={<ChatPage />} />
      <Route path="/c/:sessionId/runs/:runId" element={<ChatPage />} />
      <Route path="/artifacts" element={<ArtifactsPage />} />
      <Route path="/files" element={<FilesPage />} />
      <Route path="/images" element={<ImagesPage />} />
      <Route path="/archive" element={<ArchivePage dataSource={dataSource} />} />
      <Route path="/new" element={<NewSessionPage />} />
    </Route>
    <Route path="*" element={<NotFoundPage />} />
  </Routes>;
}
