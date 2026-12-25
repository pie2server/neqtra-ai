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
    <div className={cn('mx-auto grid w-full max-w-6xl gap-12 px-6 py-24 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 lg:py-32', className)}>
      <div className="lg:sticky lg:top-28 lg:self-start">
        {eyebrow && (
          <p className="eyebrow mb-4">
            {eyebrow}
          </p>
        )}
        <h2 className="site-title">
          {title}
        </h2>
        {subtitle && (
          <p className="site-lead mt-5">
            {subtitle}
          </p>
        )}
      {contact && (
        <p className="mt-8 text-ink3">
          Still have a question?{' '}
          {contact.href.startsWith('/') ? (
            <Link
              to={contact.href}
              className="font-semibold text-ink underline decoration-line2 underline-offset-4 hover:decoration-strong transition-colors"
            >
              {contact.label}
            </Link>
          ) : (
            <a
              href={contact.href}
              className="font-semibold text-ink underline decoration-line2 underline-offset-4 hover:decoration-strong transition-colors"
            >
              {contact.label}
            </a>
          )}
        </p>
      )}
      </div>

      <div className="divide-y divide-line border-y border-line">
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
                  className="flex w-full items-center justify-between gap-6 rounded-lg py-6 text-left font-display text-lg font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-leaf-500/40 sm:text-xl transition-colors"
                >
                  <span>{item.question}</span>
                  <span
                    className={cn(
                      'grid h-8 w-8 shrink-0 place-items-center rounded-full border transition-colors duration-300',
                      isOpen
                        ? 'border-strong bg-strong text-white'
                        : 'border-line bg-well text-ink3'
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
                    <p className="max-w-2xl pb-7 leading-relaxed text-ink2">
                      {item.answer}
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

    </div>
  );
}

export default CenteredFaq;
