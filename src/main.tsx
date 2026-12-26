import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main>
      <h1>{__APP_NAME__}</h1>
      <p>This app is being built. Please check back soon.</p>
    </main>
  </StrictMode>,
);
