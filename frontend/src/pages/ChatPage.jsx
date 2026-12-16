import React, { useEffect, useRef, useState } from 'react';
import { Copy, Check, Send, Mic, Square, X, ThumbsUp, ThumbsDown, Database, ShieldAlert } from 'lucide-react';
import {
  streamChatMessage,
  transcribeAudioBlob,
  submitChatFeedback,
  confirmChatAction,
  cancelChatAction,
} from '../lib/api.js';
import { RichMessageRenderer } from '../components/RichMessageRenderer.jsx';
import { KpiMenu } from '../components/KpiMenu.jsx';
import { BRAND } from '../config/brand.js';

const MAX_RECORD_SECONDS = 60;

function pickSupportedAudioMime() {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((type) => window.MediaRecorder.isTypeSupported?.(type)) || '';
}

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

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
  const [openSourcesIds, setOpenSourcesIds] = useState({});
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState('');
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordTimerRef = useRef(null);
  const recordStartRef = useRef(0);
  const cancelRecordingRef = useRef(false);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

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
      roleLabel: BRAND.assistantLabel,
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
      // Layer 4: send last 6 visible turns as compact fallback history in case server restarted
      const compactClientHistory = messages
        .filter((m) => !m.pending && m.text && (m.role === 'user' || m.role === 'bot'))
        .slice(-6)
        .map((m) => ({
          role: m.role === 'user' ? 'user' : 'assistant',
          content: String(m.text).slice(0, 1400),
        }));

      const result = await streamChatMessage({
        token: session.token,
        sessionId: session.sessionId,
        message: clean,
        targetTenantId: activeTenant?.id,
        clientHistory: compactClientHistory,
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
                sources: Array.isArray(result.sources) ? result.sources : [],
                pendingAction: result.pending_action || null,
                actionState: result.pending_action ? 'pending' : null,
                actionResultMsg: '',
                executionId: result.executionId || '',
                userQuestion: clean,
                feedback: null,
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

  function toggleSources(msgId) {
    setOpenSourcesIds((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  }

  async function handleFeedback(msg, rating) {
    if (msg.feedback === rating) return;
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, feedback: rating } : m)));
    try {
      await submitChatFeedback(session.token, {
        rating,
        sessionId: session.sessionId,
        executionId: msg.executionId || '',
        companyName: activeTenant?.company_name || session.companyName || '',
        userQuestion: msg.userQuestion || '',
        assistantExcerpt: String(msg.text || '').slice(0, 800),
        sources: msg.sources || [],
      });
    } catch {
      // keep optimistic UI quietly
    }
  }

  async function handleConfirmAction(msg) {
    const act = msg.pendingAction;
    if (!act || msg.actionState !== 'pending') return;
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, actionState: 'executing' } : m)));
    try {
      const res = await confirmChatAction(session.token, act.actionId);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? { ...m, actionState: 'confirmed', actionResultMsg: res.message || '✅ Acción ejecutada en Odoo.' }
            : m
        )
      );
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? { ...m, actionState: 'error', actionResultMsg: err.message || '❌ Error al ejecutar la acción.' }
            : m
        )
      );
    }
  }

  async function handleCancelAction(msg) {
    const act = msg.pendingAction;
    if (!act || msg.actionState !== 'pending') return;
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, actionState: 'executing' } : m)));
    try {
      const res = await cancelChatAction(session.token, act.actionId);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? { ...m, actionState: 'cancelled', actionResultMsg: res.message || '✖️ Acción cancelada.' }
            : m
        )
      );
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? { ...m, actionState: 'cancelled', actionResultMsg: err.message || '✖️ Acción cancelada.' }
            : m
        )
      );
    }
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

  function cleanupRecorderTracks() {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }

  async function startRecording() {
    setVoiceError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder === 'undefined') {
      setVoiceError('Tu navegador no soporta grabación de audio. Usa Chrome, Edge o Safari actualizado.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      cancelRecordingRef.current = false;

      const mimeType = pickSupportedAudioMime();
      const recorderOptions = mimeType
        ? { mimeType, audioBitsPerSecond: 32000 }
        : { audioBitsPerSecond: 32000 };
      const recorder = new window.MediaRecorder(stream, recorderOptions);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        const elapsedSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const chunks = audioChunksRef.current;
        const resolvedMime = recorder.mimeType || mimeType || 'audio/webm';
        cleanupRecorderTracks();
        setRecording(false);
        setRecordSeconds(0);

        if (cancelRecordingRef.current || chunks.length === 0) {
          return;
        }

        const audioBlob = new Blob(chunks, { type: resolvedMime });
        setTranscribing(true);
        try {
          const result = await transcribeAudioBlob({
            token: session.token,
            sessionId: session.sessionId,
            targetTenantId: activeTenant?.id,
            blob: audioBlob,
            durationSec: elapsedSec,
          });
          if (result.usage) {
            onUsageUpdate(result.usage);
          }
          const transcribed = String(result.text || '').trim();
          if (!transcribed) {
            setVoiceError('No se detectó voz clara en el audio. Intenta hablar más cerca del micrófono.');
          } else {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcribed}` : transcribed));
            setTimeout(() => inputRef.current?.focus(), 40);
          }
        } catch (err) {
          setVoiceError(err.message || 'No se pudo transcribir el audio.');
        } finally {
          setTranscribing(false);
        }
      };

      recordStartRef.current = Date.now();
      setRecordSeconds(0);
      setRecording(true);
      recorder.start(250);

      recordTimerRef.current = setInterval(() => {
        const sec = Math.floor((Date.now() - recordStartRef.current) / 1000);
        setRecordSeconds(sec);
        if (sec >= MAX_RECORD_SECONDS && recorder.state === 'recording') {
          recorder.stop();
        }
      }, 300);
    } catch (err) {
      cleanupRecorderTracks();
      setRecording(false);
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        setVoiceError('Permiso de micrófono denegado. Habilítalo en el ícono del candado del navegador.');
      } else {
        setVoiceError('No se pudo iniciar el micrófono. Verifica que tengas un micrófono conectado.');
      }
    }
  }

  function stopRecording() {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state === 'recording') {
      cancelRecordingRef.current = false;
      rec.stop();
    }
  }

  function cancelRecording() {
    const rec = mediaRecorderRef.current;
    cancelRecordingRef.current = true;
    if (rec && rec.state === 'recording') {
      rec.stop();
    } else {
      cleanupRecorderTracks();
      setRecording(false);
      setRecordSeconds(0);
    }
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

            {msg.pendingAction && (
              <div className="action-confirm-card">
                <div className="action-confirm-header">
                  <ShieldAlert size={16} />
                  <strong>
                    {msg.pendingAction.actionLabel} — <code>{msg.pendingAction.model}</code>
                  </strong>
                </div>
                <div className="action-confirm-fields">
                  {(msg.pendingAction.previewFields || []).map((f, idx) => (
                    <div key={idx} className="action-confirm-row">
                      <span className="action-confirm-label">{f.label}:</span>
                      <span className="action-confirm-val">{f.value}</span>
                    </div>
                  ))}
                </div>
                {msg.actionState === 'pending' && (
                  <div className="action-confirm-buttons">
                    <button
                      type="button"
                      className="btn-action-confirm"
                      onClick={() => handleConfirmAction(msg)}
                    >
                      ✅ Confirmar y ejecutar en Odoo
                    </button>
                    <button
                      type="button"
                      className="btn-action-cancel"
                      onClick={() => handleCancelAction(msg)}
                    >
                      ✖️ Cancelar
                    </button>
                  </div>
                )}
                {msg.actionState === 'executing' && (
                  <div className="action-confirm-status">
                    <span className="spinner" /> Ejecutando operación en Odoo...
                  </div>
                )}
                {(msg.actionState === 'confirmed' ||
                  msg.actionState === 'cancelled' ||
                  msg.actionState === 'error') && (
                  <div className={`action-confirm-result ${msg.actionState}`}>
                    {msg.actionResultMsg}
                  </div>
                )}
              </div>
            )}

            {msg.role === 'bot' && !msg.pending && msg.executionId && (
              <div className="msg-footer-bar">
                {Array.isArray(msg.sources) && msg.sources.length > 0 && (
                  <button
                    type="button"
                    className="btn-sources-toggle"
                    onClick={() => toggleSources(msg.id)}
                  >
                    <Database size={12} />
                    {openSourcesIds[msg.id]
                      ? `Ocultar fuentes (${msg.sources.length})`
                      : `Ver fuentes (${msg.sources.length})`}
                  </button>
                )}
                <div className="msg-feedback-group">
                  <button
                    type="button"
                    className={`btn-feedback ${msg.feedback === 'up' ? 'active-up' : ''}`}
                    onClick={() => handleFeedback(msg, 'up')}
                    title="Respuesta útil / exacta"
                  >
                    <ThumbsUp size={12} />
                  </button>
                  <button
                    type="button"
                    className={`btn-feedback ${msg.feedback === 'down' ? 'active-down' : ''}`}
                    onClick={() => handleFeedback(msg, 'down')}
                    title="Reportar error o dato inexacto"
                  >
                    <ThumbsDown size={12} />
                  </button>
                  {msg.feedback && (
                    <span className="msg-feedback-ack">
                      {msg.feedback === 'up' ? '¡Gracias!' : 'Reportado para auditoría'}
                    </span>
                  )}
                </div>
              </div>
            )}

            {openSourcesIds[msg.id] && Array.isArray(msg.sources) && msg.sources.length > 0 && (
              <div className="msg-sources-drawer">
                {msg.sources.map((s, idx) => (
                  <div key={idx} className={`msg-source-item ${s.ok ? 'ok' : 'err'}`}>
                    <span>{s.ok ? '✅' : '⚠️'}</span>
                    <code>{s.tool}</code>
                    {s.model && s.model !== 'compuesto' && <span className="src-model">({s.model})</span>}
                    <span className="src-summary">— {s.summary}</span>
                  </div>
                ))}
              </div>
            )}

            {msg.meta && <div className="msg-meta">{msg.meta}</div>}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {voiceError && (
        <div className="voice-error-banner" role="alert">
          <span>🎙️ {voiceError}</span>
          <button
            type="button"
            className="voice-error-close"
            onClick={() => setVoiceError('')}
            aria-label="Cerrar aviso"
          >
            <X size={13} />
          </button>
        </div>
      )}

      <form className="input-bar" onSubmit={handleSubmit}>
        <KpiMenu
          disabled={sending || recording || transcribing}
          onSelectPrompt={sendMessage}
          onPrefillInput={handlePrefillAction}
        />
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            recording
              ? `🎙️ Grabando dictado (${formatDuration(recordSeconds)} / 1:00)... pulsa Detener para transcribir`
              : transcribing
                ? '🎙️ Transcribiendo tu dictado...'
                : 'Consulta KPIs, dicta por voz o da órdenes: cotización, factura, pago, tarea u horas...'
          }
          disabled={recording || transcribing}
          autoComplete="off"
          required
        />
        {recording ? (
          <div className="voice-controls">
            <button
              type="button"
              className="btn-mic recording"
              onClick={stopRecording}
              title="Detener y transcribir"
            >
              <Square size={14} />
              <span className="btn-mic-timer">{formatDuration(recordSeconds)}</span>
            </button>
            <button
              type="button"
              className="btn-mic-cancel"
              onClick={cancelRecording}
              title="Cancelar grabación (sin consumo)"
              aria-label="Cancelar grabación"
            >
              <X size={15} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={`btn-mic ${transcribing ? 'transcribing' : ''}`}
            onClick={startRecording}
            disabled={sending || transcribing}
            title="Dictar consulta por voz"
            aria-label="Dictar consulta por voz"
          >
            {transcribing ? <span className="spinner" /> : <Mic size={16} />}
          </button>
        )}
        <button
          type="submit"
          className="btn-send"
          disabled={sending || recording || transcribing || !input.trim()}
        >
          <Send size={15} />
          Consultar
        </button>
      </form>
    </>
  );
}
