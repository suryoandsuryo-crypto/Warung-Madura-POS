import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.jsx';
import './styles.css';

registerSW({ immediate: true });
// Minta browser agar data IndexedDB tidak dihapus otomatis saat memori penuh
navigator.storage?.persist?.();

createRoot(document.getElementById('root')).render(<App />);
