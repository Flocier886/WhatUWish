import { MoreHorizontal } from 'lucide-react';
import { Fragment } from 'react';
import { useNavigate } from 'react-router-dom';
import { DropdownMenu, DropdownMenuItem, IconButton } from '@/components/ui';
import { implementedTargets } from './command-targets';

interface MoreMenuProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

/** 顶栏“更多”：与命令面板共用入口清单，只列已实现路由，无数量装饰。 */
export function MoreMenu({ open, onOpenChange }: MoreMenuProps) {
  const navigate = useNavigate();

  return <DropdownMenu open={open} onOpenChange={onOpenChange} label="更多入口"
    className="wb-menu wb-more-menu"
    trigger={(triggerProps) => <IconButton {...triggerProps} label="更多入口">
      <MoreHorizontal size={18} aria-hidden="true" />
    </IconButton>}>
    {implementedTargets.map((target, index) => {
      const Icon = target.icon;
      return <Fragment key={target.id}>
        {(index === 0 || implementedTargets[index - 1].group !== target.group)
          && <div className="wb-menu-label">{target.group}</div>}
        <DropdownMenuItem onSelect={() => navigate(target.path)}>
          <Icon size={16} aria-hidden="true" />
          <span>{target.label}</span>
          <small>{target.description}</small>
        </DropdownMenuItem>
      </Fragment>;
    })}
  </DropdownMenu>;
}
