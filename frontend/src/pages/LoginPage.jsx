import React, { useState } from 'react';
import { loginRequest } from '../lib/api.js';
import { BRAND } from '../config/brand.js';

export function LoginPage({ onLoginSuccess, onOpenTerms, termsAccepted, setTermsAccepted }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await loginRequest(username.trim(), password);
      onLoginSuccess(data);
    } catch (err) {
      setError(err.message || 'Credenciales inválidas o usuario inactivo');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="brand-header">
          <div className="brand-badge">
            <img src={BRAND.logoLogin} alt={BRAND.companyName} />
          </div>
          <h1>{BRAND.companyName}</h1>
          <p>
            {BRAND.subtitle}
            <br />
            {BRAND.tagline}
          </p>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="username">Usuario asignado</label>
            <input
              id="username"
              type="text"
              placeholder={BRAND.loginPlaceholder}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
            />
          </div>

          <div className="form-group">
            <label htmlFor="password">Contraseña de acceso</label>
            <input
              id="password"
              type="password"
              placeholder="••••••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
          </div>

          <div className="terms-check-row">
            <input
              id="accept-terms"
              type="checkbox"
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
              required
            />
            <label htmlFor="accept-terms">
              Acepto los{' '}
              <button type="button" className="link-terms" onClick={onOpenTerms}>
                Términos y Condiciones de Uso
              </button>
              . Entiendo que la IA puede cometer errores y que las conversaciones no se almacenan al
              cerrar el sitio.
            </label>
          </div>

          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? 'Verificando credenciales...' : 'Conectar a mi Odoo ERP'}
          </button>

          {error && <div className="error-msg">{error}</div>}
        </form>

        <div className="login-footer">
          ¿Necesitas activar IA en tu Odoo? Escríbenos a{' '}
          <a
            href={`https://wa.me/${BRAND.whatsappDigits}?text=${encodeURIComponent(
              `Hola ${BRAND.companyName}, quiero información sobre el Asistente IA para Odoo`
            )}`}
            target="_blank"
            rel="noreferrer"
          >
            WhatsApp {BRAND.whatsappDisplay}
          </a>
        </div>
      </div>
    </div>
  );
}
