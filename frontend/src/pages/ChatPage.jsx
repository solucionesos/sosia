import React, { useEffect, useRef, useState } from 'react';
import { Copy, Check, Send } from 'lucide-react';
import { streamChatMessage } from '../lib/api.js';
import { RichMessageRenderer } from '../components/RichMessageRenderer.jsx';
import { KpiMenu } from '../components/KpiMenu.jsx';

function formatTimeNow() {
  return new Date().toLocaleTimeString('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function ChatPage({ session, activeTenant, messages, setMessages, onUsageUpdate }) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function sendMessage(textToSend) {
    const clean = String(textToSend || '').trim();
    if (!clean || sending) return;

    const userMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      roleLabel: session.username,
      time: formatTimeNow(),
      text: clean,
      meta: '',
    };

    const botId = `b_${Date.now() + 1}`;
    const placeholderBot = {
      id: botId,
      role: 'bot',
      roleLabel: 'Asistente SOS IA',
      time: formatTimeNow(),
      text: '',
      statusText: 'Consultando tu sistema Odoo en tiempo real...',
      meta: '',
      pending: true,
    };

    setInput('');
    setSending(true);
    setMessages((prev) => [...prev, userMsg, placeholderBot]);

    try {
      const result = await streamChatMessage({
        token: session.token,
        sessionId: session.sessionId,
        message: clean,
        targetTenantId: activeTenant?.id,
        onStatus: (statusMsg) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, statusText: statusMsg } : m))
          );
        },
        onToolCall: (toolMsg) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, statusText: toolMsg } : m))
          );
        },
      });

      const u = result.usage || {};
      const secs = ((result.duration_ms || 0) / 1000).toFixed(1);
      const metaStr =
        `⚡ Tokens turno: ${(u.turn_total_tokens || 0).toLocaleString('es-CO')} ` +
        `(Prompt: ${(u.turn_prompt_tokens || 0).toLocaleString('es-CO')} | ` +
        `Respuesta: ${(u.turn_completion_tokens || 0).toLocaleString('es-CO')} | ` +
        `Iteraciones LLM: ${u.llm_iterations || 1} | ${secs}s)`;

      setMessages((prev) =>
        prev.map((m) =>
          m.id === botId
            ? {
                ...m,
                text: result.output || 'Sin respuesta.',
                meta: metaStr,
                pending: false,
                statusText: '',
              }
            : m
        )
      );

      onUsageUpdate(u);
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === botId
            ? {
                ...m,
                text: err.message || '❌ Error al procesar la consulta.',
                pending: false,
                statusText: '',
              }
            : m
        )
      );
    } finally {
      setSending(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    sendMessage(input);
  }

  function handleCopy(msg) {
    navigator.clipboard?.writeText(msg.text || '').then(() => {
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1500);
    });
  }

  function handlePrefillAction(template) {
    setInput(template);
    setTimeout(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      // Select the first [Placeholder] inside the template for fast editing!
      const match = template.match(/\[[^\]]+\]/);
      if (match && match.index !== undefined) {
        el.setSelectionRange(match.index, match.index + match[0].length);
      }
    }, 30);
  }

  return (
    <>
      <div className="messages-container">
        {messages.map((msg) => (
          <div key={msg.id} className={`msg ${msg.role}`}>
            <div className="msg-header">
              <div className="msg-time">
                {msg.role === 'user' ? `👤 ${msg.roleLabel}` : `🤖 ${msg.roleLabel}`} • {msg.time}
              </div>
              {msg.role === 'bot' && !msg.pending && (
                <button
                  type="button"
                  className="btn-copy-msg"
                  onClick={() => handleCopy(msg)}
                  title="Copiar respuesta"
                >
                  {copiedId === msg.id ? <Check size={13} /> : <Copy size={13} />}
                  {copiedId === msg.id ? 'Copiado' : 'Copiar'}
                </button>
              )}
            </div>

            <div className="msg-content">
              {msg.pending ? (
                <div className="thinking-status">
                  <span className="spinner" />
                  <span>{msg.statusText || 'Consultando Odoo...'}</span>
                </div>
              ) : msg.role === 'bot' ? (
                <RichMessageRenderer content={msg.text} />
              ) : (
                msg.text
              )}
            </div>

            {msg.meta && <div className="msg-meta">{msg.meta}</div>}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <form className="input-bar" onSubmit={handleSubmit}>
        <KpiMenu
          disabled={sending}
          onSelectPrompt={sendMessage}
          onPrefillInput={handlePrefillAction}
        />
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Consulta KPIs o da órdenes: crear cotización, facturar, enviar correo, registrar pago, tarea u horas..."
          autoComplete="off"
          required
        />
        <button type="submit" className="btn-send" disabled={sending || !input.trim()}>
          <Send size={15} />
          Consultar
        </button>
      </form>
    </>
  );
}
