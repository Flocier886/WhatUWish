import { FolderOpen, Image, type LucideIcon } from 'lucide-react';

/**
 * T-28 唯一入口清单：只登记 App.tsx 已存在的路由。
 * 新增库/能力页面前，不得把 `/files`、`/knowledge`、`/sop`、`/agents`、`/featured` 放进来。
 */
export interface CommandTarget {
  id: 'artifacts' | 'images';
  label: string;
  path: string;
  group: '库' | '能力';
  icon: LucideIcon;
  keywords: readonly string[];
}

export const implementedTargets: readonly CommandTarget[] = [
  {
    id: 'artifacts', label: '产物库', path: '/artifacts', group: '库', icon: FolderOpen,
    keywords: ['artifacts', '产物', '文件', '交付'],
  },
  {
    id: 'images', label: '图片生成', path: '/images', group: '能力', icon: Image,
    keywords: ['images', '图片', '生图', '生成'],
  },
];

/** 真实可导航路径；测试据此断言没有死链。 */
export const implementedTargetPaths = implementedTargets.map((target) => target.path);
