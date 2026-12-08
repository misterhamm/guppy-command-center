import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { StoreProvider } from './state/store.jsx';
import App from './App.jsx';
import { AuthProvider } from './state/auth.jsx';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AuthProvider>
      <StoreProvider>
        <App />
      </StoreProvider>
    </AuthProvider>
  </React.StrictMode>
);
