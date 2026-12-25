import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** Open dialogs, innermost last, so Escape and the focus trap only act on the top one. */
const dialogStack: HTMLElement[] = [];

interface DialogOverlayProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onClick'> {
  onClose: () => void;
  /** Accessible name when there is no visible heading to point at. */
  label?: string;
  labelledBy?: string;
  /** Close when the backdrop is clicked (default true). */
  closeOnBackdrop?: boolean;
}

/**
 * The backdrop and behaviour every dialog needs (D3): role="dialog", aria-modal, an accessible name,
 * Escape to close, focus moved in on open, Tab kept inside, and focus returned to the opener on close.
 * Visual styling stays with the caller via className.
 */
export function DialogOverlay({ onClose, label, labelledBy, closeOnBackdrop = true, className, children, ...rest }: DialogOverlayProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const el = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialogStack.push(el);
    // Labelled by its first heading unless told otherwise.
    if (!labelledBy && !label) {
      const heading = el.querySelector('h1, h2, h3');
      if (heading) {
        heading.id ||= `dialog-title-${Math.random().toString(36).slice(2, 9)}`;
        el.setAttribute('aria-labelledby', heading.id);
      }
    }
    const first = el.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? el.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? el).focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== el) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === 'Tab') {
        const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
        if (!items.length) return e.preventDefault();
        const firstItem = items[0];
        const lastItem = items[items.length - 1];
        if (e.shiftKey && document.activeElement === firstItem) {
          e.preventDefault();
          lastItem.focus();
        } else if (!e.shiftKey && document.activeElement === lastItem) {
          e.preventDefault();
          firstItem.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      dialogStack.splice(dialogStack.indexOf(el), 1);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [label, labelledBy]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      aria-labelledby={labelledBy}
      tabIndex={-1}
      className={cn('outline-none', className)}
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onCloseRef.current();
      }}
      {...rest}
    >
      {children}
    </div>
  );
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  maxWidthClass = 'max-w-lg',
  children,
  footer,
}: ModalProps) {
  const titleId = useId();
  if (!open) return null;

  return createPortal(
    <DialogOverlay
      onClose={onClose}
      labelledBy={title ? titleId : undefined}
      className="fixed inset-0 z-[60] bg-[#14202a]/40 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
    >
      <div
        className={cn(
          'w-full bg-white/95 backdrop-blur-md border border-[rgba(20,32,42,0.1)] rounded-[22px] shadow-[0_24px_60px_-18px_rgba(20,40,56,0.34)] overflow-hidden animate-scale-in',
          maxWidthClass
        )}
      >
        {(title || description) && (
          <div className="px-5 py-4 border-b border-[rgba(20,32,42,0.08)] flex items-start justify-between gap-4">
            <div className="min-w-0">
              {title && (
                <h2 id={titleId} className="text-sm font-semibold text-[#14202a]">
                  {title}
                </h2>
              )}
              {description && <p className="text-xs text-[#4c5a65] mt-0.5">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dialog"
              className="h-7 w-7 rounded-full text-[#4c5a65] hover:text-[#14202a] hover:bg-black/[0.06] flex items-center justify-center shrink-0 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        <div className="p-5 max-h-[75vh] overflow-y-auto">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 border-t border-[rgba(20,32,42,0.08)] bg-[rgba(20,32,42,0.03)] flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </DialogOverlay>,
    document.body
  );
}
