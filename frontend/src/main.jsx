import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { BRAND } from './config/brand.js';
import './styles.css';

document.documentElement.dataset.brand = BRAND.id;
document.title = BRAND.pageTitle;

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
