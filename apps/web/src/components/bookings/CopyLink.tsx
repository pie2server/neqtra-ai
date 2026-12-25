import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';

export function CopyLink({ url, label }: { url: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const style = 'h-8 w-8 grid place-items-center rounded-md text-[#4B5563] hover:bg-[#F1F3F6]';
  return (
    <span className="inline-flex shrink-0">
      <button
        type="button"
        aria-label={`Copy link to ${label}`}
        className={style}
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? <Check className="h-4 w-4 text-[#059669]" /> : <Copy className="h-4 w-4" />}
      </button>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open ${label}`}
        className={style}
      >
        <ExternalLink className="h-4 w-4" />
      </a>
    </span>
  );
}
