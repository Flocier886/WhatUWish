import { FileText, FolderOpen, Image as ImageIcon } from 'lucide-react';

export interface CapabilityEntry {
  id: 'artifacts' | 'files' | 'images';
  title: string;
  /** 是什么 */
  description: string;
  /** 什么时候用 */
  when: string;
  /** 第一次怎么用 */
  first: string;
  to: string;
  icon: typeof FileText;
}

/** 特殊能力的统一说明：顶栏菜单、首页卡片、输入区菜单共用同一份文案。 */
export const capabilities: CapabilityEntry[] = [
  {
    id: 'artifacts',
    title: '产物库',
    description: '找回任务生成的报告、表格和图片。',
    when: '任务完成后想再看结果，或跨会话找旧产物。',
    first: '打开任意产物，查看来源或下载副本。',
    to: '/artifacts',
    icon: FileText,
  },
  {
    id: 'files',
    title: '文件库',
    description: '管理上传给 Agent 的文件。',
    when: '要把 PDF、表格或图片交给 Agent。',
    first: '先上传文件，再在对话里引用它。',
    to: '/files',
    icon: FolderOpen,
  },
  {
    id: 'images',
    title: '图片生成',
    description: '生成封面、插图或配图。',
    when: '需要图片素材，或想把报告配图。',
    first: '描述画面和比例，生成后下载或继续编辑。',
    to: '/images',
    icon: ImageIcon,
  },
];
