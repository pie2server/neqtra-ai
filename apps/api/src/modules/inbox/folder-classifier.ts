import type { MailFolder } from '@neqtra/database';

export interface FolderSignals {
  fromEmail: string;
  subject: string;
  bodyText: string;
  /** Folder/category assigned by Gmail or Outlook, when known. */
  providerFolder?: 'spam' | 'trash' | 'promotions' | 'other';
  /** List-Unsubscribe / List-Id / Precedence: bulk header present. */
  isBulk?: boolean;
  /** SPF/DKIM/DMARC failure reported by the receiving server. */
  authFailed?: boolean;
  /** The contact is a lead, or we have already replied to them. */
  isKnownContact?: boolean;
}

export interface FolderDecision {
  folder: MailFolder;
  reason: string;
}

const AUTOMATED_SENDER =
  /^(?:no-?reply|do-?not-?reply|newsletters?|news|marketing|promo(?:tion)?s?|offers?|deals?|mailer|updates?|hello-news)(?:[+._-].*)?@/i;

// A footer link, not a person asking to be unsubscribed: those replies must stay in Inbox
const BULK_FOOTER =
  /(?:click (?:here|below) to unsubscribe|unsubscribe (?:here|from this (?:list|email)|at any time|\||<?https?:)|(?:manage|update|email) (?:your |my )?(?:email )?preferences|view (?:this email |it )?in (?:your |a )?browser|you(?:'re| are) receiving this (?:email|message|newsletter))/i;

const TRANSACTIONAL =
  /\b(?:invoice|receipt|order (?:confirm|#|number)|payment (?:received|failed|due)|password|verification code|verify your email|security alert|sign-?in|one-time (?:code|password)|otp|shipped|delivery update|booking confirm|calendar invite|meeting (?:invite|confirmed))/i;

const PROMOTIONAL =
  /(?:\b\d{1,3}\s?% (?:off|discount)|\b(?:flash |summer |winter |holiday |black friday |cyber monday )?sale (?:ends|is on|now)|\bflash sale\b|\bcoupon\b|\bpromo code\b|\bdiscount code\b|\blimited[- ]time (?:offer|deal)|\bfree shipping\b|\bshop now\b|\bbuy (?:one|1) get\b|\bexclusive (?:offer|deal)|\bspecial offer\b|\bblack friday\b|\bsave (?:up to )?[$€£₹]\s?\d|\bdeals? of the (?:day|week))/i;

const SPAM_SIGNALS: RegExp[] = [
  /\b(?:lottery|you(?:'ve| have) won|claim your (?:prize|reward|winnings)|unclaimed (?:funds|inheritance)|next of kin)\b/i,
  /\b(?:double your (?:money|bitcoin|crypto)|guaranteed (?:returns?|income|profits?)|risk[- ]free (?:investment|profit)|get rich|make \$?\d[\d,]* (?:a|per) (?:day|week))\b/i,
  /\b(?:your account (?:has been|will be|is) (?:suspended|locked|limited|terminated)|verify your (?:account|identity|wallet) (?:immediately|now|within)|confirm your (?:bank|card|wallet) details)\b/i,
  /\b(?:seed phrase|wallet (?:validation|synchroni[sz]ation)|gift cards?.{0,40}(?:code|urgent|asap)|send .{0,20}(?:bitcoin|btc|usdt))\b/i,
  /\b(?:cheap|buy|online) (?:viagra|cialis|pharmacy|replica watches)\b|\bonline casino\b/i,
  /\b(?:buy|get|increase) (?:your )?(?:domain authority|backlinks)\b|\b(?:rank (?:your (?:site|website) )?#?1 (?:on|in) google)\b/i,
];

/**
 * Decides where an email belongs. A lead hidden in Spam costs more than a promotion left in
 * Inbox, so heuristics need corroborating evidence and never apply to known contacts.
 */
export function classifyFolder(s: FolderSignals): FolderDecision {
  if (s.providerFolder === 'spam') {
    return { folder: 'SPAM', reason: 'Marked as spam by your email provider' };
  }
  if (s.providerFolder === 'trash') {
    return { folder: 'TRASH', reason: 'Deleted in your mailbox' };
  }
  if (s.isKnownContact) {
    return { folder: 'INBOX', reason: 'Known contact: a lead, or someone you have replied to' };
  }
  if (s.providerFolder === 'promotions') {
    return { folder: 'PROMOTIONS', reason: 'Categorised as a promotion by your email provider' };
  }

  const text = `${s.subject}\n${s.bodyText.slice(0, 20_000)}`;

  const letters = s.subject.replace(/[^a-z]/gi, '');
  const shouting = letters.length >= 12 && letters === letters.toUpperCase();
  const phraseHits = SPAM_SIGNALS.filter((re) => re.test(text)).length;
  const spamScore =
    phraseHits * 2 + (s.authFailed ? 2 : 0) + (shouting ? 1 : 0) + (/[!$]{3,}/.test(text) ? 1 : 0);
  if (phraseHits > 0 && spamScore >= 3) {
    return { folder: 'SPAM', reason: 'Several scam or junk signals in the message' };
  }

  const bulk = Boolean(s.isBulk) || BULK_FOOTER.test(text) || AUTOMATED_SENDER.test(s.fromEmail);
  if (bulk) {
    if (TRANSACTIONAL.test(s.subject)) {
      return { folder: 'INBOX', reason: 'Account or order update' };
    }
    if (PROMOTIONAL.test(text)) {
      return { folder: 'PROMOTIONS', reason: 'Bulk email with a sale or discount offer' };
    }
    if (s.isBulk || BULK_FOOTER.test(text)) {
      return { folder: 'MARKETING', reason: 'Newsletter or mailing-list email' };
    }
  }
  return { folder: 'INBOX', reason: 'Looks like a personal message' };
}
