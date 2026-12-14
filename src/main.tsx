import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { queryClient } from './lib/queries';
import './index.css';

// Split deployments: VITE_API_ORIGIN (a public URL, never a secret) points /api calls at the backend.
const apiOrigin = (import.meta.env.VITE_API_ORIGIN as string | undefined)?.replace(/\/$/, '');
if (apiOrigin) {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) =>
    nativeFetch(typeof input === 'string' && input.startsWith('/api/') ? `${apiOrigin}${input}` : input, init);
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>
);
