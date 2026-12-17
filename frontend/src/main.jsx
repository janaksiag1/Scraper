import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import Admin2DialerPage from './pages/Admin2DialerPage.jsx';

const isAdmin2Route = window.location.pathname.replace(/\/+$/, '') === '/admin2';

createRoot(document.getElementById('root')).render(
  <StrictMode>{isAdmin2Route ? <Admin2DialerPage /> : <App />}</StrictMode>
);
