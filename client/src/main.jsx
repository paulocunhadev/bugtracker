import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// Aplica o tema escolhido antes do primeiro paint (evita "flash" de tema errado)
if (localStorage.getItem('bugtracker_theme') === 'dark') document.body.classList.add('dark');

createRoot(document.getElementById('root')).render(<App />);
