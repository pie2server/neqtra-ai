import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  widthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'w-full max-w-[420px]',
  children,
  footer,
}: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[60] bg-black/30 backdrop-blur-[1px] flex justify-end animate-fade-in"
      onClick={onClose}
    >
      <div
        className={cn(
          'h-full bg-white border-l border-[#E5E7EB] shadow-elevated flex flex-col animate-slide-in-right',
          widthClass
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-[#111827] truncate">{title}</h2>}
            {subtitle && <p className="text-xs text-[#6B7280] mt-0.5 truncate">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="h-7 w-7 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-[#F1F3F6] flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 border-t border-[#E5E7EB] bg-[#F8F9FB] flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
