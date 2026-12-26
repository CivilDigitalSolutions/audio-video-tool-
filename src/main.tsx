import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { Controller } from './app/controller';
import { registerServiceWorker } from './app/updates';
import './styles.css';

const controller = new Controller();
void controller.start();
void registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App controller={controller} />
  </StrictMode>,
);
