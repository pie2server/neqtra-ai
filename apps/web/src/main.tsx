import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { queryClient } from './lib/query-client';
import './index.css';
import './phone.css';
import { startPhoneApp } from './lib/phone-app';

// Polyfill crypto.randomUUID for plain-HTTP mobile LAN / iOS Home Screen contexts
if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID !== 'function') {
  const fallbackRandomUUID = (): `${string}-${string}-${string}-${string}-${string}` => {
    const bytes = new Uint8Array(16);
    if (typeof globalThis.crypto.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  try {
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      value: fallbackRandomUUID,
      configurable: true,
      writable: true,
    });
  } catch {
    (globalThis.crypto as unknown as { randomUUID: typeof fallbackRandomUUID }).randomUUID =
      fallbackRandomUUID;
  }
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] flex items-center justify-center bg-[#F8F9FB] p-6">
          <div className="max-w-sm w-full rounded-2xl bg-white border border-slate-200 p-6 text-center shadow-sm space-y-3">
            <img src="/icons/icon-green-192.png" alt="Neqtra AI" className="h-12 w-12 mx-auto rounded-xl" />
            <h1 className="text-base font-bold text-slate-900">Something went wrong</h1>
            <p className="text-xs text-slate-500 break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full h-10 rounded-xl bg-[#10B981] text-white text-xs font-semibold"
            >
              Reload Neqtra AI
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

startPhoneApp();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </RootErrorBoundary>
  </React.StrictMode>
);
