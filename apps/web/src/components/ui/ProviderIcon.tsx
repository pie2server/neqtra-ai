import type { SVGProps } from 'react';

interface ProviderIconProps extends SVGProps<SVGSVGElement> {
  provider: string;
  size?: number;
}

export function ProviderIcon({ provider, size = 18, className = '', ...props }: ProviderIconProps) {
  const key = provider.toLowerCase().replace(/[\s_-]+/g, '');
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    className: `shrink-0 ${className}`,
    ...props,
  };

  // Gmail multicolor M
  if (key.includes('gmail')) {
    return (
      <svg {...common}>
        <path d="M2 6.5V17.5C2 18.33 2.67 19 3.5 19H6V11.2L12 15.6L18 11.2V19H20.5C21.33 19 22 18.33 22 17.5V6.5C22 5.2 20.52 4.46 19.48 5.22L12 10.75L4.52 5.22C3.48 4.46 2 5.2 2 6.5Z" fill="#EA4335" />
        <path d="M2 6.5V17.5C2 18.33 2.67 19 3.5 19H6V11.2L2 8.25V6.5Z" fill="#4285F4" />
        <path d="M22 6.5V17.5C22 18.33 21.33 19 20.5 19H18V11.2L22 8.25V6.5Z" fill="#34A853" />
        <path d="M18 11.2L22 8.25V6.5C22 5.2 20.52 4.46 19.48 5.22L18 6.32V11.2Z" fill="#FBBC04" />
        <path d="M6 11.2L2 8.25V6.5C2 5.2 3.48 4.46 4.52 5.22L6 6.32V11.2Z" fill="#C5221F" />
      </svg>
    );
  }

  // Microsoft Outlook
  if (key.includes('outlook') || key.includes('microsoft')) {
    return (
      <svg {...common}>
        <rect x="9" y="4" width="13" height="16" rx="2" fill="#0364B8" />
        <path d="M9 9.5L15.5 13.5L22 9.5V18C22 19.1 21.1 20 20 20H9V9.5Z" fill="#28A8EA" />
        <path d="M9 6C9 4.9 9.9 4 11 4H20C21.1 4 22 4.9 22 6V9.5L15.5 13.5L9 9.5V6Z" fill="#0078D4" />
        <rect x="2" y="7" width="10" height="10" rx="2" fill="#0A59A3" />
        <circle cx="7" cy="12" r="2.8" stroke="white" strokeWidth="1.8" />
      </svg>
    );
  }

  // Google Calendar (31 badge)
  if (key.includes('googlecalendar') || key === 'calendar') {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="18" height="18" rx="3" fill="#FFFFFF" stroke="#4285F4" strokeWidth="2" />
        <path d="M3 6C3 4.34 4.34 3 6 3H18C19.66 3 21 4.34 21 6V8H3V6Z" fill="#4285F4" />
        <path d="M16 21H18C19.66 21 21 19.66 21 18V16L16 21Z" fill="#EA4335" />
        <path d="M3 16V18C3 19.66 4.34 21 6 21H8V16H3Z" fill="#34A853" />
        <path d="M8 16H16V21H8V16Z" fill="#FBBC04" />
        <text x="12" y="15" textAnchor="middle" fill="#1F2937" fontSize="8" fontWeight="700" fontFamily="system-ui, sans-serif">
          31
        </text>
      </svg>
    );
  }

  // Slack 4-color hash
  if (key.includes('slack')) {
    return (
      <svg {...common}>
        <path d="M6.5 14.5C6.5 15.6 5.6 16.5 4.5 16.5C3.4 16.5 2.5 15.6 2.5 14.5C2.5 13.4 3.4 12.5 4.5 12.5H6.5V14.5Z" fill="#E01E5A" />
        <path d="M7.5 14.5C7.5 13.4 8.4 12.5 9.5 12.5C10.6 12.5 11.5 13.4 11.5 14.5V19.5C11.5 20.6 10.6 21.5 9.5 21.5C8.4 21.5 7.5 20.6 7.5 19.5V14.5Z" fill="#E01E5A" />
        <path d="M9.5 6.5C8.4 6.5 7.5 5.6 7.5 4.5C7.5 3.4 8.4 2.5 9.5 2.5C10.6 2.5 11.5 3.4 11.5 4.5V6.5H9.5Z" fill="#36C5F0" />
        <path d="M9.5 7.5C10.6 7.5 11.5 8.4 11.5 9.5C11.5 10.6 10.6 11.5 9.5 11.5H4.5C3.4 11.5 2.5 10.6 2.5 9.5C2.5 8.4 3.4 7.5 4.5 7.5H9.5Z" fill="#36C5F0" />
        <path d="M17.5 9.5C17.5 8.4 18.4 7.5 19.5 7.5C20.6 7.5 21.5 8.4 21.5 9.5C21.5 10.6 20.6 11.5 19.5 11.5H17.5V9.5Z" fill="#2EB67D" />
        <path d="M16.5 9.5C16.5 10.6 15.6 11.5 14.5 11.5C13.4 11.5 12.5 10.6 12.5 9.5V4.5C12.5 3.4 13.4 2.5 14.5 2.5C15.6 2.5 16.5 3.4 16.5 4.5V9.5Z" fill="#2EB67D" />
        <path d="M14.5 17.5C15.6 17.5 16.5 18.4 16.5 19.5C16.5 20.6 15.6 21.5 14.5 21.5C13.4 21.5 12.5 20.6 12.5 19.5V17.5H14.5Z" fill="#ECB22E" />
        <path d="M14.5 16.5C13.4 16.5 12.5 15.6 12.5 14.5C12.5 13.4 13.4 12.5 14.5 12.5H19.5C20.6 12.5 21.5 13.4 21.5 14.5C21.5 15.6 20.6 16.5 19.5 16.5H14.5Z" fill="#ECB22E" />
      </svg>
    );
  }

  // LinkedIn blue badge
  if (key.includes('linkedin')) {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="4" fill="#0A66C2" />
        <circle cx="7.2" cy="7.3" r="1.4" fill="white" />
        <rect x="6" y="10" width="2.4" height="8" rx="0.5" fill="white" />
        <path d="M11 10H13.3V11.2C13.8 10.4 14.7 9.8 16 9.8C18.1 9.8 19 11.1 19 13.4V18H16.6V13.9C16.6 12.7 16.2 12 15.1 12C14 12 13.4 12.7 13.4 13.9V18H11V10Z" fill="white" />
      </svg>
    );
  }

  // WhatsApp green bubble
  if (key.includes('whatsapp')) {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="10" fill="#25D366" />
        <path d="M16.5 14.6C16.2 15.3 15 16 14.1 16.1C13.4 16.2 12.6 16.2 10.5 15.2C8.1 14 6.6 11.4 6.5 11.2C6.4 11 5.6 9.9 5.6 8.8C5.6 7.7 6.2 7.2 6.4 6.9C6.6 6.7 6.9 6.6 7.2 6.6H7.7C7.9 6.6 8.1 6.7 8.3 7.1C8.5 7.6 9 8.9 9.1 9C9.1 9.1 9.2 9.3 9 9.5C8.9 9.7 8.8 9.9 8.6 10.1C8.4 10.3 8.2 10.5 8.4 10.8C8.6 11.1 9.3 12.3 10.4 13.2C11.7 14.3 12.7 14.6 13.1 14.8C13.4 14.9 13.6 14.9 13.8 14.7C14 14.4 14.6 13.8 14.8 13.5C15 13.2 15.2 13.3 15.5 13.4C15.8 13.5 17 14.1 17.3 14.2C17.5 14.4 17.6 14.5 16.5 14.6Z" fill="white" />
      </svg>
    );
  }

  // Smartlead purple badge
  if (key.includes('smartlead')) {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="5" fill="#6D5DF6" />
        <path d="M7.5 13.5L16 8.5V15.5L7.5 13.5Z" fill="white" />
        <rect x="6" y="11" width="2.5" height="3.2" rx="0.8" fill="white" />
        <circle cx="8.5" cy="16.2" r="1.3" fill="#DDD6FE" />
      </svg>
    );
  }

  // Instantly blue square + white lightning
  if (key.includes('instantly')) {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="5" fill="#3B82F6" />
        <path d="M13.2 5.5L7.5 13H12L10.8 18.5L16.5 11H12L13.2 5.5Z" fill="white" />
      </svg>
    );
  }

  // EmailBison blue bison
  if (key.includes('emailbison')) {
    return (
      <svg {...common}>
        <path
          d="M5 14.5C4.5 12 6 9.5 8.5 9C10 8.5 12 8.2 14.5 8.5C17 8.8 19 10.5 19.5 12.5C20 14 19 15.5 18 16V18H16V15.8H11V18H9V15.5C7 15.5 5.3 15.2 5 14.5Z"
          fill="#2563EB"
        />
        <circle cx="16.8" cy="11.5" r="0.9" fill="white" />
      </svg>
    );
  }

  // ManyReach black rounded square + white M
  if (key.includes('manyreach')) {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="5" fill="#111827" />
        <path
          d="M6.5 16V8.5L12 13L17.5 8.5V16"
          stroke="white"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Plusvibe coral-red square + white P mark
  if (key.includes('plusvibe')) {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="5" fill="#F05252" />
        <path d="M8.5 16.5V7.5H13.5C15.2 7.5 16.3 8.6 16.3 10.2C16.3 11.8 15.2 12.8 13.5 12.8H11.2V16.5H8.5Z" fill="white" />
      </svg>
    );
  }

  // Sendkit clean text mark
  if (key.includes('sendkit')) {
    return (
      <svg {...common}>
        <rect x="1.5" y="5.5" width="21" height="13" rx="3.5" fill="#EFF6FF" />
        <text
          x="12"
          y="14"
          textAnchor="middle"
          fill="#1E3A8A"
          fontSize="5.4"
          fontWeight="700"
          fontFamily="system-ui, sans-serif"
        >
          sendkit
        </text>
      </svg>
    );
  }

  // Lemlist blue square + stylized E/L
  if (key.includes('lemlist')) {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="5" fill="#2563EB" />
        <path d="M8 7.5V16.5H16M8 12H14.5M8 7.5H15.5" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  // HeyReach colorful gradient + hand
  if (key.includes('heyreach')) {
    return (
      <svg {...common}>
        <defs>
          <linearGradient id="heyreachGrad" x1="0" y1="0" x2="24" y2="24">
            <stop offset="0%" stopColor="#EC4899" />
            <stop offset="50%" stopColor="#8B5CF6" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="20" height="20" rx="5" fill="url(#heyreachGrad)" />
        <path
          d="M9 13V8.5C9 7.9 9.9 7.9 9.9 8.5V11.5M9.9 11.5V7.5C9.9 6.9 10.9 6.9 10.9 7.5V11.5M10.9 11.5V8C10.9 7.4 11.9 7.4 11.9 8V11.8M11.9 11.8V9.2C11.9 8.6 12.9 8.6 12.9 9.2V13.8C12.9 15.8 11.5 17 9.8 17C8.2 17 7 15.8 7 14.2V11.8"
          stroke="white"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Prosp purple-blue heart/ribbon
  if (key.includes('prosp')) {
    return (
      <svg {...common}>
        <path
          d="M12 19L5.8 13.2C4.2 11.6 4.2 9 5.8 7.5C7.3 6 9.8 6 11.3 7.5L12 8.2L12.7 7.5C14.2 6 16.7 6 18.2 7.5C19.8 9 19.8 11.6 18.2 13.2L12 19Z"
          fill="#6366F1"
        />
        <path
          d="M12 19L18.2 13.2C19.8 11.6 19.8 9 18.2 7.5C16.7 6 14.2 6 12.7 7.5L12 8.2V19Z"
          fill="#38BDF8"
          fillOpacity="0.85"
        />
      </svg>
    );
  }

  // Expandi sky-blue cloud rocket
  if (key.includes('expandi')) {
    return (
      <svg {...common}>
        <path
          d="M7 16.5H16.5C18.4 16.5 20 15 20 13.2C20 11.5 18.7 10.2 17 10C16.4 7.7 14.3 6 11.8 6C9.5 6 7.5 7.5 6.8 9.6C5.1 10 3.8 11.5 3.8 13.3C3.8 15.1 5.2 16.5 7 16.5Z"
          stroke="#0EA5E9"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M11 13.5L14.5 10M14.5 10H11.8M14.5 10V12.7" stroke="#0EA5E9" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  // GetSales coral circle with white Get
  if (key.includes('getsales')) {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="10" fill="#F05252" />
        <text
          x="12"
          y="14.5"
          textAnchor="middle"
          fill="white"
          fontSize="7.2"
          fontWeight="700"
          fontFamily="system-ui, sans-serif"
        >
          Get
        </text>
      </svg>
    );
  }

  // AimFox orange geometric fox
  if (key.includes('aimfox')) {
    return (
      <svg {...common}>
        <path d="M4.5 14.5L16.5 6.5L13.5 13L18 17.5L4.5 14.5Z" fill="#F97316" />
        <path d="M13.5 13L19.5 9L18 17.5L13.5 13Z" fill="#EA580C" />
      </svg>
    );
  }

  // Gelee black jellyfish
  if (key.includes('gelee')) {
    return (
      <svg {...common}>
        <path d="M6.5 12C6.5 8.7 9 6 12 6C15 6 17.5 8.7 17.5 12H6.5Z" fill="currentColor" />
        <path d="M9 13.5V18M12 13.5V19M15 13.5V18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }

  // ReactIn teal-blue in square
  if (key.includes('reactin')) {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="4.5" fill="#0284C7" />
        <text
          x="12"
          y="15.8"
          textAnchor="middle"
          fill="white"
          fontSize="11"
          fontWeight="800"
          fontFamily="system-ui, sans-serif"
        >
          in
        </text>
      </svg>
    );
  }

  // HubSpot orange sprocket
  if (key.includes('hubspot')) {
    return (
      <svg {...common}>
        <circle cx="13" cy="12" r="4" stroke="#FF7A59" strokeWidth="2.2" />
        <circle cx="18.5" cy="6.5" r="2" fill="#FF7A59" />
        <circle cx="18.5" cy="17.5" r="2" fill="#FF7A59" />
        <circle cx="6" cy="12" r="2" fill="#FF7A59" />
        <path d="M15.8 9.2L17.2 7.8M15.8 14.8L17.2 16.2M9 12H8" stroke="#FF7A59" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }

  // Salesforce cyan cloud
  if (key.includes('salesforce')) {
    return (
      <svg {...common}>
        <path d="M7.5 18H17C19.2 18 21 16.3 21 14.2C21 12.3 19.6 10.7 17.8 10.5C17.2 7.9 14.9 6 12.1 6C9.7 6 7.7 7.4 6.8 9.5C4.7 9.8 3 11.6 3 13.8C3 16.1 5 18 7.5 18Z" fill="#00A1E0" />
      </svg>
    );
  }

  // Pipedrive green P
  if (key.includes('pipedrive')) {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="10" fill="#017737" />
        <path d="M9.5 17V7.5H13C14.7 7.5 15.8 8.6 15.8 10.2C15.8 11.8 14.7 12.9 13 12.9H9.5" stroke="white" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  // Cal.com black circle badge
  if (key.includes('calcom') || key === 'cal') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="10" fill="#111827" />
        <text
          x="12"
          y="15"
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize="8.5"
          fontWeight="700"
          fontFamily="system-ui, sans-serif"
        >
          Cal
        </text>
      </svg>
    );
  }

  // Calendly blue ring
  if (key.includes('calendly')) {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9.5" fill="#006BFF" />
        <path d="M15.5 9.2C14.7 8.2 13.5 7.6 12.1 7.6C9.6 7.6 7.7 9.6 7.7 12C7.7 14.4 9.6 16.4 12.1 16.4C13.5 16.4 14.7 15.8 15.5 14.8" stroke="white" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    );
  }

  // n8n coral nodes
  if (key.includes('n8n')) {
    return (
      <svg {...common}>
        <circle cx="6" cy="12" r="2.6" fill="#EA4B71" />
        <circle cx="18" cy="7.5" r="2.6" fill="#EA4B71" />
        <circle cx="18" cy="16.5" r="2.6" fill="#EA4B71" />
        <path d="M8.5 11.2L15.5 8.4M8.5 12.8L15.5 15.6" stroke="#EA4B71" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }

  // Google Sheets green
  if (key.includes('sheets')) {
    return (
      <svg {...common}>
        <rect x="4" y="2.5" width="16" height="19" rx="2.5" fill="#0F9D58" />
        <path d="M8 9.5H16M8 13H16M8 16.5H16M11.5 9.5V16.5" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  // CRMs 4-square multicolor badge
  if (key === 'crm' || key === 'crms') {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="8" height="8" rx="2" fill="#FF7A59" />
        <rect x="13" y="3" width="8" height="8" rx="2" fill="#00A1E0" />
        <rect x="3" y="13" width="8" height="8" rx="2" fill="#017737" />
        <rect x="13" y="13" width="8" height="8" rx="2" fill="#111827" />
      </svg>
    );
  }

  // LinkedIn outreach tools (HeyReach, Expandi, Aimfox, GetSales)
  if (key.includes('heyreach') || key.includes('expandi') || key.includes('aimfox') || key.includes('getsales')) {
    const bg = key.includes('heyreach')
      ? '#4F46E5'
      : key.includes('expandi')
        ? '#0284C7'
        : key.includes('aimfox')
          ? '#EA580C'
          : '#0D9488';
    const letter = key.includes('heyreach')
      ? 'H'
      : key.includes('expandi')
        ? 'E'
        : key.includes('aimfox')
          ? 'A'
          : 'G';
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={bg} />
        <text x="12" y="15.5" textAnchor="middle" fill="#FFFFFF" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">
          {letter}
        </text>
      </svg>
    );
  }

  // Close, Attio, GoHighLevel CRMs
  if (key.includes('close') || key.includes('attio') || key.includes('gohighlevel') || key === 'ghl') {
    const bg = key.includes('close') ? '#1D4ED8' : key.includes('attio') ? '#141414' : '#16A34A';
    const label = key.includes('close') ? 'C' : key.includes('attio') ? 'A' : 'G';
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="6" fill={bg} />
        <text x="12" y="15.5" textAnchor="middle" fill="#FFFFFF" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">
          {label}
        </text>
      </svg>
    );
  }

  // Firecrawl, Airscale, Enrichment (Prospeo, Apollo, FullEnrich)
  if (key.includes('firecrawl')) {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="6" fill="#F97316" />
        <path d="M12 5.5C12 5.5 16.5 9.2 16.5 13C16.5 15.5 14.5 17.5 12 17.5C9.5 17.5 7.5 15.5 7.5 13C7.5 11 8.8 9.2 10.2 8.2C10.2 9.8 11.2 10.6 12 10.6C12.8 10.6 13.4 9.6 13.1 8.1C12.9 7.1 12 5.5 12 5.5Z" fill="#FFFFFF" />
      </svg>
    );
  }

  if (key.includes('airscale') || key.includes('prospeo') || key.includes('apollo') || key.includes('enrich')) {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="6" fill="#17823E" />
        <path d="M7 15L11.5 9L14.5 12.5L17 9.5" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  // Outbound / plug orange
  if (key === 'outbound' || key.includes('smtp') || key.includes('imap')) {
    return (
      <svg {...common}>
        <path d="M12 22V17M9 8V3M15 8V3M6 8H18V12C18 15.31 15.31 18 12 18C8.69 18 6 15.31 6 12V8Z" stroke="#F97316" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  // Default webhook / generic connector
  return (
    <svg {...common}>
      <circle cx="12" cy="6" r="2.5" stroke="currentColor" strokeWidth="2" />
      <circle cx="6.5" cy="17" r="2.5" stroke="currentColor" strokeWidth="2" />
      <circle cx="17.5" cy="17" r="2.5" stroke="currentColor" strokeWidth="2" />
      <path d="M10.8 8.2L7.7 14.8M13.2 8.2L16.3 14.8M9 17H15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
