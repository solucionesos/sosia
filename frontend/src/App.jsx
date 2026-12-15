import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FileText, FileDown, LogOut, Shield, MessageSquare, Zap, Building2, Smartphone } from 'lucide-react';
import { LoginPage } from './pages/LoginPage.jsx';
import { ChatPage } from './pages/ChatPage.jsx';
import { AdminPanel } from './pages/AdminPanel.jsx';
import { TermsModal } from './components/TermsModal.jsx';
import { downloadChatPdf, downloadChatTxt } from './lib/exportUtils.js';
import { fetchChatTenants, logoutRequest } from './lib/api.js';
import { BRAND } from './config/brand.js';

function generateSessionId() {
  return 'sess_' + Math.random().toString(36).substring(2, 10) + '_' + Date.now();
}

function buildWelcomeMessage(username, companyName, odooVersion) {
  return {
    id: `welcome_${Date.now()}`,
    role: 'bot',
    roleLabel: BRAND.assistantLabel,
    time: new Date().toLocaleTimeString('es-CO', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
    text: `Hola **${username}**, bienvenido a **${BRAND.appName}**, el Asistente Gerencial IA de **${BRAND.companyName}** conectado en vivo a **${companyName}** (Odoo ${odooVersion || '18'}).\n¿Qué información de facturas, ventas, tesorería, proyectos, manufactura o inventario deseas consultar hoy?`,
    meta: '',
  };
}

export default function App() {
  const [session, setSession] = useState(null);
  const [availableTenants, setAvailableTenants] = useState([]);
  const [selectedTenantId, setSelectedTenantId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [lastTurnTokens, setLastTurnTokens] = useState(0);
  const [activeView, setActiveView] = useState('chat'); // 'chat' | 'admin'
  const [termsOpen, setTermsOpen] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.navigator.standalone === true;
    setIsInstalled(Boolean(standalone));

    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  async function handleInstallApp() {
    if (installPrompt) {
      installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        setInstallPrompt(null);
      }
      return;
    }
    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    if (isIos) {
      window.alert(
        `Para instalar ${BRAND.appName} en iPhone/iPad: toca el botón Compartir (cuadro con flecha arriba) en Safari y selecciona "Agregar a pantalla de inicio".`
      );
    } else {
      window.alert(
        `Para instalar ${BRAND.appName}: abre el menú del navegador (⋮) y selecciona "Instalar aplicación" o "Agregar a pantalla de inicio".`
      );
    }
  }

  const loadSelectableTenants = useCallback(async (sess, currentSelectedId = null) => {
    if (!sess || sess.role !== 'admin') return;
    try {
      const res = await fetchChatTenants(sess.token);
      const list = res.tenants || [];
      setAvailableTenants(list);
      if (list.length > 0) {
        const stillExists = list.find((t) => t.id === currentSelectedId);
        const chosen = stillExists || list[0];
        setSelectedTenantId(chosen.id);
        if (!stillExists) {
          setMessages([buildWelcomeMessage(sess.username, chosen.company_name, chosen.odoo_version)]);
        }
      }
    } catch {
      // ignore fetch error
    }
  }, []);

  const activeTenant = useMemo(() => {
    if (!session) return null;
    if (session.role === 'admin' && availableTenants.length > 0) {
      return availableTenants.find((t) => t.id === selectedTenantId) || availableTenants[0];
    }
    return {
      id: session.id,
      username: session.username,
      company_name: session.company_name,
      odoo_url: session.odoo_url,
      odoo_version: session.odoo_version || '18',
    };
  }, [session, availableTenants, selectedTenantId]);

  useEffect(() => {
    if (session && session.role === 'admin' && activeView === 'chat') {
      loadSelectableTenants(session, selectedTenantId);
    }
  }, [activeView]);

  function handleLoginSuccess(data) {
    const newSession = {
      ...data,
      sessionId: generateSessionId(),
    };
    setSession(newSession);
    setAvailableTenants([]);
    setSelectedTenantId(null);
    setLastTurnTokens(0);
    setActiveView('chat');
    setMessages([
      buildWelcomeMessage(newSession.username, newSession.company_name, newSession.odoo_version),
    ]);

    if (newSession.role === 'admin') {
      loadSelectableTenants(newSession, null);
    }
  }

  function handleSelectTenant(newId) {
    const idNum = Number(newId);
    const chosen = availableTenants.find((t) => t.id === idNum);
    if (!chosen || !session) return;

    setSelectedTenantId(chosen.id);
    setLastTurnTokens(0);
    setSession((prev) => (prev ? { ...prev, sessionId: generateSessionId() } : prev));
    setMessages([
      buildWelcomeMessage(session.username, chosen.company_name, chosen.odoo_version),
    ]);
  }

  async function handleLogout() {
    if (session) {
      await logoutRequest(session.token, session.sessionId);
    }
    setSession(null);
    setAvailableTenants([]);
    setSelectedTenantId(null);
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

  const exportSession = useMemo(() => {
    if (!session) return null;
    return {
      ...session,
      company_name: activeTenant?.company_name || session.company_name,
      odoo_url: activeTenant?.odoo_url || session.odoo_url,
      odoo_version: activeTenant?.odoo_version || session.odoo_version,
    };
  }, [session, activeTenant]);

  const quotaInfo = useMemo(() => {
    if (!session) return null;
    const total = Number(session.total_tokens || 0);
    const limit = Number(session.token_limit || 0);
    if (limit <= 0) {
      return {
        pct: 25,
        label: 'Plan Ilimitado',
        barBg: BRAND.quotaUnlimitedBg,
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
      barBg: BRAND.quotaUnlimitedBg,
      alert: null,
    };
  }, [session]);

  const waLink = useMemo(() => {
    const msg = encodeURIComponent(
      `Hola ${BRAND.companyName}, deseo ampliar mi plan o recargar tokens de IA para mi usuario "${session?.username || ''}" de la empresa "${activeTenant?.company_name || session?.company_name || ''}".`
    );
    return `https://wa.me/${BRAND.whatsappDigits}?text=${msg}`;
  }, [session, activeTenant]);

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
              <div className="sos-mini-logo" title={BRAND.companyName}>
                <img src={BRAND.logoMini} alt={BRAND.companyName} />
              </div>
              <div>
                {session.role === 'admin' && availableTenants.length > 0 ? (
                  <div className="tenant-selector-row">
                    <span className="status-dot" />
                    <Building2 size={14} style={{ color: BRAND.primaryHex, flexShrink: 0 }} />
                    <select
                      className="tenant-selector"
                      value={activeTenant?.id || ''}
                      onChange={(e) => handleSelectTenant(e.target.value)}
                      title="Seleccionar instancia Odoo a consultar"
                    >
                      {availableTenants.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.company_name} ({t.username} • Odoo {t.odoo_version})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="tenant-title">
                    <span className="status-dot" />
                    {activeTenant?.company_name} ({session.username})
                  </div>
                )}
                <div className="tenant-sub">
                  Odoo {activeTenant?.odoo_version || '18'}:{' '}
                  {activeTenant?.odoo_url || 'Sin URL configurada'}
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
                      Mes:{' '}
                      <strong>{Number(session.total_tokens || 0).toLocaleString('es-CO')}</strong> tk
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
                onClick={() => downloadChatTxt(exportSession, messages)}
                title="Descargar conversación en texto (.txt)"
              >
                <FileText size={14} /> TXT
              </button>

              <button
                type="button"
                className="btn-action"
                onClick={() => downloadChatPdf(exportSession, messages)}
                title="Descargar reporte en PDF (.pdf)"
              >
                <FileDown size={14} /> PDF
              </button>

              {!isInstalled && (
                <button
                  type="button"
                  className="btn-action"
                  onClick={handleInstallApp}
                  title={`Instalar ${BRAND.appName} como aplicación en tu celular o PC`}
                >
                  <Smartphone size={14} /> Instalar App
                </button>
              )}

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
              activeTenant={activeTenant}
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
              {BRAND.footerTagline} |{' '}
              <button type="button" className="link-terms" onClick={() => setTermsOpen(true)}>
                ⚖️ Términos y Condiciones
              </button>
            </span>
            <span>
              Mesa de Ayuda:{' '}
              <a href={`https://wa.me/${BRAND.whatsappDigits}`} target="_blank" rel="noreferrer">
                {BRAND.whatsappDisplay}
              </a>{' '}
              | <a href={`mailto:${BRAND.supportEmail}`}>{BRAND.supportEmail}</a>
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
