/**
 * Drafts that describe what the product does today. A lawyer has to check them before launch, and the
 * company's legal name, address and applicable law still have to be added.
 * Pages published in Website Studio replace them.
 */
export const LEGAL_UPDATED = '25 December 2026';

export type LegalType = 'privacy' | 'terms' | 'cookies';
export interface LegalSection {
  title: string;
  text?: string[];
  list?: string[];
}

export const LEGAL: Record<LegalType, { title: string; intro: string; sections: LegalSection[] }> = {
  privacy: {
    title: 'Privacy Policy',
    intro:
      'This policy explains which personal data Neqtra AI handles, why, and what you can do about it. “Customers” are the businesses that use Neqtra. “Contacts” are the people who email, message or call them.',
    sections: [
      {
        title: 'Who is responsible',
        text: [
          'For customer accounts and billing, we decide how the data is used. For the emails, messages, calls and contact details of a customer’s contacts, the customer decides, and we handle that data for them. If you are a contact, please ask the business you were in touch with first.',
        ],
      },
      {
        title: 'What we handle',
        list: [
          'Account data: name, email address, phone number, role, sign-in history and security settings.',
          'Billing data: plan, invoices and payment status. Card details go to the payment provider, not to us.',
          'Connected accounts: messages, calendar entries and the access keys needed to read and send them. The keys are stored encrypted.',
          'Contacts: names, contact details, notes and conversations.',
          'Calls: phone numbers, time, length, recordings, the written conversation and a summary.',
          'Documents that customers upload so that the AI can answer from them.',
          'Technical data: IP address, browser and logs that keep the service safe.',
        ],
      },
      {
        title: 'Why we use it',
        text: [
          'To run the service a customer signed up for, to charge for it, to keep it secure, to give support and to meet legal duties. We do not sell personal data.',
        ],
      },
      {
        title: 'Artificial intelligence',
        text: [
          'Neqtra uses AI models to sort messages, write replies, answer calls and make summaries. The text needed for that is sent to the AI provider the customer uses. AI can be wrong. Customers choose whether a person approves replies before they are sent.',
        ],
      },
      {
        title: 'Phone calls',
        text: [
          'When the AI receptionist answers, it says at the start that it is an AI assistant and that the call is recorded. If you do not want that, you can hang up and contact the business in another way.',
          'The business receives a summary and the written conversation. The voice service stores the recording.',
        ],
      },
      {
        title: 'Google user data',
        text: [
          'If you connect a Google account, Neqtra reads and sends email and uses your calendar only for the features you turned on. Neqtra’s use and transfer of information received from Google APIs follows the Google API Services User Data Policy, including the Limited Use requirements. We do not use it for advertising or to train general AI models.',
        ],
      },
      {
        title: 'Who receives data',
        text: ['Only companies that help us run the service, and only what each of them needs:'],
        list: [
          'Hosting and storage providers.',
          'AI model providers, such as OpenAI, Google and Anthropic.',
          'Phone, speech and voice providers, for calls.',
          'Payment providers: Stripe and Razorpay.',
          'Email delivery, for messages such as password resets.',
          'Services the customer connects, such as Gmail, Outlook, a calendar or a CRM.',
        ],
      },
      {
        title: 'Other countries',
        text: ['Some of these companies process data outside your country. Ask us if you want to know which ones and where.'],
      },
      {
        title: 'How long we keep it',
        text: [
          'As long as the customer’s account needs it. When an organization is deleted, we delete its contacts, conversations, calls and documents. We keep payment records and the security log. Copies in backups, and recordings held by the voice service, are removed separately and can exist for longer.',
        ],
      },
      {
        title: 'Security',
        text: [
          'Each customer’s data is kept apart from that of others. Access keys are encrypted, access is limited by role, and two-step sign-in is available. No system is completely safe. If something happens that affects you, we tell you as the law requires.',
        ],
      },
      {
        title: 'Your rights',
        text: [
          'Depending on where you live, you can ask to see, correct, delete or receive your data, object to its use, or withdraw consent. You can also complain to your data protection authority. Write to security@neqtra.com.',
        ],
      },
      {
        title: 'Changes',
        text: ['We update this page when our service changes, and tell customers about important changes.'],
      },
    ],
  },
  terms: {
    title: 'Terms of Service',
    intro: 'These terms apply when you use Neqtra AI. If you use it for a company, you confirm that you may agree to them on its behalf.',
    sections: [
      {
        title: 'The service',
        text: [
          'Neqtra helps businesses handle emails, messages, meetings and phone calls with the help of AI. What is included depends on your plan.',
        ],
      },
      {
        title: 'Your account',
        text: [
          'Give correct information, keep your sign-in details secret, and tell us quickly if someone else may have used your account. You are responsible for what the people you invite do.',
        ],
      },
      {
        title: 'What the AI does',
        text: [
          'AI answers can be wrong or incomplete. Check the information you give it, choose the approval setting that suits you, and do not rely on it for emergencies or for medical, legal or financial advice.',
        ],
      },
      {
        title: 'Phone calls',
        list: [
          'Only use phone numbers that belong to you. We can ask for proof.',
          'The AI tells callers that it is an AI and that the call is recorded. Do not try to hide or remove this.',
          'You are responsible for following the rules on recording, consent, telemarketing and do-not-call lists where you and your callers are.',
          'The receptionist cannot call emergency services. Your number needs another way for urgent calls.',
        ],
      },
      {
        title: 'What is not allowed',
        list: [
          'Spam, fraud, harassment or pretending to be someone else.',
          'Contacting people who asked you to stop.',
          'Content or uses that break the law or the rights of others.',
          'Attacking, overloading or copying the service, or getting around its limits.',
        ],
      },
      {
        title: 'Prices and payment',
        text: [
          'Prices and included credits are shown when you choose a plan. AI answers and call minutes use credits. When credits run out, those features stop until you add more or a new period starts.',
          'If a payment fails, we may limit the service after a grace period.',
        ],
      },
      {
        title: 'Cancelling and refunds',
        text: [
          'You can cancel at any time. Deleting your organization ends the plan at once, without a refund. If you think you were charged by mistake, write to us. Rights you have by law stay as they are.',
        ],
      },
      {
        title: 'Your data',
        text: [
          'Your data stays yours. You allow us to use it to run the service for you. You confirm that you may share it with us, and that you told your contacts what the law requires.',
        ],
      },
      {
        title: 'Other companies’ services',
        text: ['Services you connect have their own terms. We are not responsible when they change or stop working.'],
      },
      {
        title: 'Suspension',
        text: ['We can suspend an account that breaks these terms or endangers others. When we can, we tell you first.'],
      },
      {
        title: 'Responsibility',
        text: [
          'We work to keep the service running, but cannot promise that it is always available or free of errors. As far as the law allows, we are not liable for indirect losses such as lost profit. Nothing here limits liability that the law does not allow us to limit.',
        ],
      },
      { title: 'Changes and contact', text: ['We tell customers before important changes to these terms. Questions: sales@neqtra.com.'] },
    ],
  },
  cookies: {
    title: 'Cookie Policy',
    intro: 'Neqtra AI does not set advertising or tracking cookies.',
    sections: [
      {
        title: 'What we store in your browser',
        text: ['We use your browser’s local storage, which works much like cookies, for:'],
        list: [
          'Keeping you signed in.',
          'Remembering choices, such as colors, inbox labels and hidden messages.',
          'Saving forms you have not finished.',
        ],
      },
      {
        title: 'Other companies',
        text: [
          'Payment pages from Stripe and Razorpay can set their own cookies. Fonts are loaded from Google, which receives your IP address for that.',
        ],
      },
      {
        title: 'Your choice',
        text: ['You can delete this data in your browser settings. You are then signed out and your choices are reset.'],
      },
    ],
  },
};
