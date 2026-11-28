import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { AuthProvider } from '@/app/AuthProvider';
import { RuntimeProvider } from '@/app/RuntimeProvider';
import { AuthGate } from '@/features/auth/AuthGate';
import '@/styles/index.css';
import '@/styles/workbench.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <AuthGate>
        <RuntimeProvider><App /></RuntimeProvider>
      </AuthGate>
    </AuthProvider>
  </StrictMode>,
);
