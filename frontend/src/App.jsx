import React, { useMemo, useState } from 'react';
import { FileText, FileDown, LogOut, Shield, MessageSquare, Zap } from 'lucide-react';
import { LoginPage } from './pages/LoginPage.jsx';
import { ChatPage } from './pages/ChatPage.jsx';
import { AdminPanel } from './pages/AdminPanel.jsx';
import { TermsModal } from './components/TermsModal.jsx';
import { downloadChatPdf, downloadChatTxt } from './lib/exportUtils.js';
import { logoutRequest } from './lib/api.js';

function generateSessionId() {
  return 'sess_' + Math.random().toString(36).substring(2, 10) + '_' + Date.now();
}

export default function App() {
  const [session, setSession] = useState(null);
  const [messages, setMessages] = useState([]);
  const [lastTurnTokens, setLastTurnTokens] = useState(0);
  const [activeView, setActiveView] = useState('chat'); // 'chat' | 'admin'
  const [termsOpen, setTermsOpen] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);

  function handleLoginSuccess(data) {
    const newSession = {
      ...data,
      sessionId: generateSessionId(),
    };
    setSession(newSession);
    setLastTurnTokens(0);
    setActiveView('chat');
    setMessages([
      {
        id: 'welcome',
        role: 'bot',
        roleLabel: 'Asistente SOS IA',
        time: new Date().toLocaleTimeString('es-CO', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        text: `Hola **${newSession.username}**, bienvenido a **SoSIA**, el Asistente Gerencial IA de **Soluciones Open Source** conectado en vivo a **${newSession.company_name}**.\n¿Qué información de facturas, ventas, tesorería, manufactura o inventario deseas consultar hoy?`,
        meta: '',
      },
    ]);
  }

  async function handleLogout() {
    if (session) {
      await logoutRequest(session.token, session.sessionId);
    }
    setSession(null);
    setMessages([]);
    setLastTurnTokens(0);
    setActiveView('chat');
  }

  function handleUsageUpdate(usage) {
    if (!usage) return;
    setLastTurnTokens(usage.turn_total_tokens || 0);
    setSession((prev) =>
      prev
        ? {
            ...prev,
            total_tokens: usage.user_total_tokens ?? prev.total_tokens,
            user_tokens: usage.user_individual_tokens ?? prev.user_tokens,
          }
        : prev
    );
  }

  const quotaInfo = useMemo(() => {
    if (!session) return null;
    const total = Number(session.total_tokens || 0);
    const limit = Number(session.token_limit || 0);
    if (limit <= 0) {
      return {
        pct: 25,
        label: 'Plan Ilimitado',
        barBg: 'linear-gradient(90deg, #10b981, #E17726)',
        alert: null,
      };
    }
    const pct = Math.min(100, Math.round((total / limit) * 100));
    const cutInfo = session.billing_cutoff_day ? ` • Corte día ${session.billing_cutoff_day}` : '';
    const limitText =
      limit >= 1000000 ? `${(limit / 1000000).toFixed(1)}M` : `${Math.round(limit / 1000)}k`;

    if (pct >= 100) {
      return {
        pct,
        label: `${pct}% de ${limitText}${cutInfo}`,
        barBg: '#ef4444',
        alert: `🚫 Has alcanzado el 100% de los tokens de tu plan mensual (${total.toLocaleString('es-CO')} / ${limit.toLocaleString('es-CO')}).`,
      };
    }
    if (pct >= 80) {
      return {
        pct,
        label: `${pct}% de ${limitText}${cutInfo}`,
        barBg: '#f59e0b',
        alert: `⚠️ Has consumido el ${pct}% de tu plan mensual de IA. Solicita una recarga para no interrumpir tu servicio.`,
      };
    }
    return {
      pct,
      label: `${pct}% de ${limitText}${cutInfo}`,
      barBg: 'linear-gradient(90deg, #10b981, #E17726)',
      alert: null,
    };
  }, [session]);

  const waLink = useMemo(() => {
    const msg = encodeURIComponent(
      `Hola Soluciones Open Source, deseo ampliar mi plan o recargar tokens de IA para mi usuario "${session?.username || ''}" de la empresa "${session?.company_name || ''}".`
    );
    return `https://wa.me/573053162229?text=${msg}`;
  }, [session]);

  return (
    <>
      {!session ? (
        <LoginPage
          onLoginSuccess={handleLoginSuccess}
          onOpenTerms={() => setTermsOpen(true)}
          termsAccepted={termsAccepted}
          setTermsAccepted={setTermsAccepted}
        />
      ) : (
        <div className="app-shell">
          <header className="top-bar">
            <div className="tenant-info">
              <div className="sos-mini-logo" title="Soluciones Open Source">
                <img src="/sos-logo.png" alt="Soluciones Open Source" />
              </div>
              <div>
                <div className="tenant-title">
                  <span className="status-dot" />
                  {session.company_name} ({session.username})
                </div>
                <div className="tenant-sub">
                  Odoo {session.odoo_version || '18'}: {session.odoo_url || 'Sin URL configurada'}
                </div>
              </div>
            </div>

            <div className="stats-bar">
              <div className="token-pill" title="Tokens utilizados en la última consulta">
                Turno: <strong>{lastTurnTokens.toLocaleString('es-CO')}</strong> tk
              </div>

              <div className="token-pill" title="Consumo mensual acumulado del plan">
                <div className="quota-wrap">
                  <div className="quota-label">
                    <span>
                      Mes: <strong>{Number(session.total_tokens || 0).toLocaleString('es-CO')}</strong> tk
                    </span>
                    <span>{quotaInfo?.label}</span>
                  </div>
                  <div className="quota-bar-bg">
                    <div
                      className="quota-bar-fill"
                      style={{
                        width: `${quotaInfo?.pct || 0}%`,
                        background: quotaInfo?.barBg,
                      }}
                    />
                  </div>
                </div>
              </div>

              {session.role === 'admin' && (
                <button
                  type="button"
                  className={`btn-action ${activeView === 'admin' ? 'active' : ''}`}
                  onClick={() => setActiveView(activeView === 'admin' ? 'chat' : 'admin')}
                >
                  {activeView === 'admin' ? <MessageSquare size={14} /> : <Shield size={14} />}
                  {activeView === 'admin' ? 'Chat' : 'Admin'}
                </button>
              )}

              <button
                type="button"
                className="btn-action"
                onClick={() => downloadChatTxt(session, messages)}
                title="Descargar conversación en texto (.txt)"
              >
                <FileText size={14} /> TXT
              </button>

              <button
                type="button"
                className="btn-action"
                onClick={() => downloadChatPdf(session, messages)}
                title="Descargar reporte en PDF (.pdf)"
              >
                <FileDown size={14} /> PDF
              </button>

              <a className="btn-upgrade" href={waLink} target="_blank" rel="noreferrer">
                <Zap size={14} /> Recargar / Plan
              </a>

              <button type="button" className="btn-logout" onClick={handleLogout}>
                <LogOut size={14} /> Salir
              </button>
            </div>
          </header>

          {quotaInfo?.alert && (
            <div className="quota-alert-banner">
              <span>{quotaInfo.alert}</span>
              <a className="btn-upgrade" href={waLink} target="_blank" rel="noreferrer">
                Solicitar Recarga por WhatsApp
              </a>
            </div>
          )}

          {activeView === 'admin' && session.role === 'admin' ? (
            <AdminPanel token={session.token} />
          ) : (
            <ChatPage
              session={session}
              messages={messages}
              setMessages={setMessages}
              onUsageUpdate={handleUsageUpdate}
            />
          )}

          <div className="ai-disclaimer-bar">
            ⚠️ <strong>Aviso:</strong> Este asistente usa IA y puede cometer errores; verifica
            siempre datos críticos en Odoo. El chat no se guarda y se borra al cerrar la página
            (descarga copia en <strong>TXT</strong> o <strong>PDF</strong>).{' '}
            <button type="button" className="link-terms" onClick={() => setTermsOpen(true)}>
              Ver Términos y Condiciones
            </button>
          </div>

          <footer className="chat-footer">
            <span>
              Soluciones Open Source — Expertos en Odoo 18 Community & IA |{' '}
              <button type="button" className="link-terms" onClick={() => setTermsOpen(true)}>
                ⚖️ Términos y Condiciones
              </button>
            </span>
            <span>
              Mesa de Ayuda:{' '}
              <a href="https://wa.me/573053162229" target="_blank" rel="noreferrer">
                +57 305 316 2229
              </a>{' '}
              | <a href="mailto:luis.varon@solucionesos.com">luis.varon@solucionesos.com</a>
            </span>
          </footer>
        </div>
      )}

      <TermsModal
        open={termsOpen}
        onClose={() => setTermsOpen(false)}
        onAccept={() => {
          setTermsAccepted(true);
          setTermsOpen(false);
        }}
      />
    </>
  );
}
