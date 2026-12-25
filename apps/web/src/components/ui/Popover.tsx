import React, { useEffect, useRef } from 'react';
import { cn } from '../../lib/cn';

interface PopoverProps {
  open: boolean;
  onClose: () => void;
  trigger: React.ReactNode;
  align?: 'left' | 'right';
  widthClass?: string;
  children: React.ReactNode;
}

export function Popover({
  open,
  onClose,
  trigger,
  align = 'right',
  widthClass = 'w-72',
  children,
}: PopoverProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  return (
    <div ref={containerRef} className="relative inline-block">
      {trigger}
      {open && (
        <div
          className={cn(
            'absolute top-full mt-2 z-50 rounded-2xl border border-[#E5E7EB] bg-white shadow-elevated p-3 animate-scale-in',
            align === 'right' ? 'right-0' : 'left-0',
            widthClass
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}
