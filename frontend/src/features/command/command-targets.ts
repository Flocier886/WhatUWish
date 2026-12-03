import { Files, FolderOpen, Image, type LucideIcon } from 'lucide-react';

/**
 * T-28 唯一入口清单：只登记 App.tsx 已存在的路由。
 * `/files` 已由 T-38 注册；`/knowledge`、`/sop`、`/agents`、`/featured` 仍未实现，不得放进来。
 */
export interface CommandTarget {
  id: 'artifacts' | 'files' | 'images';
  label: string;
  path: string;
  group: '库' | '能力';
  icon: LucideIcon;
  keywords: readonly string[];
  /** 给用户看的能力说明；替代路径等工程信息。 */
  description: string;
}

export const implementedTargets: readonly CommandTarget[] = [
  {
    id: 'artifacts', label: '产物库', path: '/artifacts', group: '库', icon: FolderOpen,
    keywords: ['artifacts', '产物', '文件', '交付'], description: '查看运行产出的文件',
  },
  {
    id: 'files', label: '文件库', path: '/files', group: '库', icon: Files,
    keywords: ['files', '文件', '上传', '配额'], description: '按会话管理上传文件',
  },
  {
    id: 'images', label: '图片生成', path: '/images', group: '能力', icon: Image,
    keywords: ['images', '图片', '生图', '生成'], description: '生成与编辑图片',
  },
];

/** 真实可导航路径；测试据此断言没有死链。 */
export const implementedTargetPaths = implementedTargets.map((target) => target.path);
