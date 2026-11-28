import './styles.css';
import './i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AuthProvider } from './lib/auth';
import { toastError } from './lib/notify';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: 1 },
    // Never retry mutations automatically: financial/admin actions must not be duplicated.
    mutations: { retry: false },
  },
});

// Safety net (DJ-AUDIT-0021): any async failure that escaped its handler is still shown to the user.
window.addEventListener('unhandledrejection', (e) => {
  if ((e.reason as Error | undefined)?.name === 'AbortError') return;
  toastError(e.reason);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
