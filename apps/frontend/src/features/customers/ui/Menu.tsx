/** "More" menu on Radix Dropdown Menu: arrow keys move, Enter picks, Esc closes. */
import { useRef, type ReactNode } from 'react';
import * as M from '@radix-ui/react-dropdown-menu';

export interface MenuAction {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  /** Draw a line above this item. */
  separator?: boolean;
}

export function Menu({ trigger, items, label }: { trigger: ReactNode; items: MenuAction[]; label: string }) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <M.Root>
      <M.Trigger asChild aria-label={label} ref={triggerRef}>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={6} className="cx-menu cx-page">
          {items.map((it) => (
            <div key={it.label}>
              {it.separator && <M.Separator className="cx-menu-sep" />}
              <M.Item className={`cx-menu-item ${it.danger ? 'danger' : ''}`}
                // Open dialogs after the menu has closed and given focus back to its trigger, so the
                // dialog returns focus there when it closes (not to the removed menu item).
                onSelect={() => { window.setTimeout(() => { triggerRef.current?.focus(); it.onSelect(); }, 0); }}>
                {it.icon}<span>{it.label}</span>
              </M.Item>
            </div>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
