import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { Controller } from './app/controller';
import { registerServiceWorker } from './app/updates';
import './styles.css';

const root = createRoot(document.getElementById('root')!);

if (window.top !== window.self) {
  // A page's own security policy cannot forbid framing without a header, which GitHub Pages does
  // not allow. Refusing to run stops another site disguising the Record and Delete buttons.
  root.render(
    <main>
      <p>
        {__APP_NAME__} does not run inside another page.{' '}
        <a href={import.meta.env.BASE_URL} target="_blank" rel="noopener noreferrer">
          Open it in its own tab
        </a>
      </p>
    </main>,
  );
} else {
  const controller = new Controller();
  void controller.start();
  void registerServiceWorker();
  root.render(
    <StrictMode>
      <App controller={controller} />
    </StrictMode>,
  );
}
