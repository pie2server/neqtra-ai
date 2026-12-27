Scalar.createApiReference('#docs', {
  url: '/api/docs.json',
  // Requests go straight to Neqtra. Never set proxyUrl: API keys would pass through another company.
  telemetry: false,
  agent: { disabled: true },
  mcp: { disabled: true },
  hideClientButton: true,
  showDeveloperTools: 'never',
  withDefaultFonts: false,
  defaultHttpClient: { targetKey: 'shell', clientKey: 'curl' },
  customCss: `
    :root {
      --scalar-font: Geist, system-ui, sans-serif;
      --scalar-font-code: 'JetBrains Mono', monospace;
      --scalar-custom-header-height: 56px;
    }
    .light-mode { --scalar-color-accent: #3d4be0; }
    .dark-mode { --scalar-color-accent: #8c97ff; --scalar-background-1: #0a0e1f; --scalar-background-2: #0e1226; --scalar-background-3: #1f2747; --scalar-border-color: #1f2747; }
  `,
});

const copy = document.getElementById('copy');
copy.addEventListener('click', async () => {
  try {
    const res = await fetch('/api/docs/llms.txt');
    if (!res.ok) throw new Error(String(res.status));
    await navigator.clipboard.writeText(await res.text());
    copy.textContent = 'Copied';
  } catch {
    copy.textContent = 'Could not copy';
  }
  setTimeout(() => (copy.textContent = 'Copy for AI'), 2000);
});
