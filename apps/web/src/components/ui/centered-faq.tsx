import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Plus } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface FaqItem {
  question: string;
  answer: string;
}

export interface CenteredFaqProps {
  eyebrow?: string;
  title?: string;
  subtitle?: string;
  items: FaqItem[];
  /** Allow several answers open at once. */
  multiple?: boolean;
  contact?: { label: string; href: string };
  className?: string;
}

/**
 * Centered FAQ accordion adapted from MC²'s Centered FAQ for framer-motion
 * and Tailwind CSS v3, with smooth height animation, rotating plus icon,
 * and accessible accordion semantics.
 */
export function CenteredFaq({
  eyebrow,
  title = 'Frequently asked questions',
  subtitle = "Everything you need to know before you start. Can't find an answer? Talk to us.",
  items,
  multiple = false,
  contact = { label: 'Contact support', href: '/contact' },
  className,
}: CenteredFaqProps) {
  const [open, setOpen] = useState<number[]>([0]);
  const reduce = useReducedMotion();
  const base = useId();

  const toggle = (i: number) =>
    setOpen((cur) =>
      cur.includes(i) ? cur.filter((x) => x !== i) : multiple ? [...cur, i] : [i]
    );

  return (
    <div className={cn('mx-auto w-full max-w-3xl px-4 sm:px-6 py-16', className)}>
      <div className="text-center">
        {eyebrow && (
          <p className="text-xs font-semibold uppercase tracking-wider text-[#2EB34D] mb-2">
            {eyebrow}
          </p>
        )}
        <h2 className="font-display text-2xl sm:text-4xl leading-tight font-bold tracking-[-0.025em] text-[#171717]">
          {title}
        </h2>
        {subtitle && (
          <p className="mx-auto mt-3 max-w-xl text-sm sm:text-[15px] text-[#4B5563] leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>

      <div className="mt-10 divide-y divide-[#E5E7EB] rounded-3xl border border-[#E5E7EB] bg-white px-2 sm:px-4 shadow-[0_12px_36px_-22px_rgba(15,23,42,0.12)]">
        {items.map((item, i) => {
          const isOpen = open.includes(i);
          const btn = `${base}-q${i}`;
          const panel = `${base}-a${i}`;
          return (
            <div key={item.question}>
              <h3>
                <button
                  id={btn}
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panel}
                  onClick={() => toggle(i)}
                  className="flex w-full items-center justify-between gap-6 rounded-2xl px-3 py-5 text-left text-[15px] font-semibold text-[#171717] outline-none focus-visible:ring-2 focus-visible:ring-[#39C95A]/40 sm:text-base transition-colors"
                >
                  <span>{item.question}</span>
                  <span
                    className={cn(
                      'grid h-8 w-8 shrink-0 place-items-center rounded-full border transition-colors duration-300',
                      isOpen
                        ? 'border-[#171717] bg-[#171717] text-white'
                        : 'border-[#E5E7EB] bg-[#F8F9FB] text-[#6B7280]'
                    )}
                  >
                    <Plus
                      className={cn(
                        'h-4 w-4 transition-transform duration-300',
                        isOpen && 'rotate-45'
                      )}
                      aria-hidden="true"
                    />
                  </span>
                </button>
              </h3>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    id={panel}
                    role="region"
                    aria-labelledby={btn}
                    initial={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
                    animate={reduce ? { opacity: 1 } : { height: 'auto', opacity: 1 }}
                    exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
                    transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <p className="max-w-2xl px-3 pb-5 text-sm sm:text-[15px] leading-relaxed text-[#4B5563]">
                      {item.answer}
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      {contact && (
        <p className="mt-8 text-center text-sm text-[#6B7280]">
          Still have a question?{' '}
          {contact.href.startsWith('/') ? (
            <Link
              to={contact.href}
              className="font-semibold text-[#171717] underline decoration-[#D1D5DB] underline-offset-4 hover:decoration-[#171717] transition-colors"
            >
              {contact.label}
            </Link>
          ) : (
            <a
              href={contact.href}
              className="font-semibold text-[#171717] underline decoration-[#D1D5DB] underline-offset-4 hover:decoration-[#171717] transition-colors"
            >
              {contact.label}
            </a>
          )}
        </p>
      )}
    </div>
  );
}

export default CenteredFaq;
