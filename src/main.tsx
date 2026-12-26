import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './frontend/App';
import { AppProvider } from './frontend/store';
import './frontend/index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </React.StrictMode>,
);
