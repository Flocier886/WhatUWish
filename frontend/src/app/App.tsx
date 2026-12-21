import { lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { ToastProvider } from '@/components/ui';
import { ProtectedWorkspace } from './ProtectedWorkspace';
import { LazyRoute } from './RouteFallback';

/** 页面按路由拆分：入口只保留壳与 Provider，页面 chunk 在进入路由时加载。 */
const loadHomePage = () => import('@/pages/HomePage').then((module) => ({ default: module.HomePage }));
const loadChatPage = () => import('@/pages/ChatPage').then((module) => ({ default: module.ChatPage }));
const loadLoginPage = () => import('@/pages/LoginPage').then((module) => ({ default: module.LoginPage }));
const loadArtifactsPage = () => import('@/pages/ArtifactsPage').then((module) => ({ default: module.ArtifactsPage }));
const loadFilesPage = () => import('@/pages/FilesPage').then((module) => ({ default: module.FilesPage }));
const loadImagesPage = () => import('@/pages/ImagesPage').then((module) => ({ default: module.ImagesPage }));
const loadArchivePage = () => import('@/pages/ArchivePage').then((module) => ({ default: module.ArchivePage }));
const loadNewSessionPage = () => import('@/pages/NewSessionPage').then((module) => ({ default: module.NewSessionPage }));
const loadNotFoundPage = () => import('@/pages/NotFoundPage').then((module) => ({ default: module.NotFoundPage }));

const HomePage = lazy(loadHomePage);
const ChatPage = lazy(loadChatPage);
const LoginPage = lazy(loadLoginPage);
const ArtifactsPage = lazy(loadArtifactsPage);
const FilesPage = lazy(loadFilesPage);
const ImagesPage = lazy(loadImagesPage);
const ArchivePage = lazy(loadArchivePage);
const NewSessionPage = lazy(loadNewSessionPage);
const NotFoundPage = lazy(loadNotFoundPage);

/** 路由表：登录页公开；工作台、会话、产物、图片与内部新建会话都受守卫保护。 */
export function App({ dataSource }: { dataSource?: RuntimeDataSource } = {}) {
  return <ToastProvider>
    <Routes>
      <Route path="/login" element={<LazyRoute key="login" page={LoginPage} loader={loadLoginPage} />} />
      <Route element={<ProtectedWorkspace dataSource={dataSource} />}>
        <Route path="/" element={<LazyRoute key="home" page={HomePage} loader={loadHomePage} />} />
        {/* 会话与 Run 深链共用 ChatPage 实例，保持原有 URL 内切换语义。 */}
        <Route path="/c/:sessionId" element={<LazyRoute key="chat" page={ChatPage} loader={loadChatPage} />} />
        <Route path="/c/:sessionId/runs/:runId" element={<LazyRoute key="chat" page={ChatPage} loader={loadChatPage} />} />
        <Route path="/artifacts" element={<LazyRoute key="artifacts" page={ArtifactsPage} loader={loadArtifactsPage} />} />
        <Route path="/files" element={<LazyRoute key="files" page={FilesPage} loader={loadFilesPage} />} />
        <Route path="/images" element={<LazyRoute key="images" page={ImagesPage} loader={loadImagesPage} />} />
        <Route path="/archive" element={<LazyRoute key="archive" page={ArchivePage} loader={loadArchivePage} componentProps={{ dataSource }} />} />
        <Route path="/new" element={<LazyRoute key="new-session" page={NewSessionPage} loader={loadNewSessionPage} />} />
        {/* D112：404 也在受保护工作台外壳内渲染，窄屏深链不再是无外壳整屏状态页。 */}
        <Route path="*" element={<LazyRoute key="not-found" page={NotFoundPage} loader={loadNotFoundPage} />} />
      </Route>
    </Routes>
  </ToastProvider>;
}
