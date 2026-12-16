const API_BASE = import.meta.env.VITE_API_BASE || './api';

async function parseJson(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    throw new Error(data.message || `Error HTTP ${res.status}`);
  }
  return data;
}

export async function loginRequest(username, password) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  return parseJson(res);
}

export async function logoutRequest(token, sessionId) {
  if (!token) return;
  await fetch(`${API_BASE}/auth/logout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ sessionId }),
  }).catch(() => {});
}

export async function fetchChatTenants(token) {
  const res = await fetch(`${API_BASE}/chat/tenants`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJson(res);
}

export async function submitChatFeedback(token, payload) {
  const res = await fetch(`${API_BASE}/chat/feedback`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function confirmChatAction(token, actionId) {
  const res = await fetch(`${API_BASE}/chat/actions/${encodeURIComponent(actionId)}/confirm`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJson(res);
}

export async function cancelChatAction(token, actionId) {
  const res = await fetch(`${API_BASE}/chat/actions/${encodeURIComponent(actionId)}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJson(res);
}

/**
 * Sends a chat message to the SSE streaming endpoint and dispatches live status/tool events.
 */
export async function streamChatMessage({
  token,
  sessionId,
  message,
  targetTenantId,
  clientHistory,
  onStatus,
  onToolCall,
}) {
  const res = await fetch(`${API_BASE}/chat/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      sessionId,
      message,
      ...(targetTenantId ? { targetTenantId } : {}),
      ...(Array.isArray(clientHistory) && clientHistory.length > 0 ? { clientHistory } : {}),
    }),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.output || errData.message || `Error HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let finalResult = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() || '';

    for (const chunk of chunks) {
      let eventType = 'message';
      let dataStr = '';
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;

      let payload;
      try {
        payload = JSON.parse(dataStr);
      } catch {
        continue;
      }

      if (eventType === 'status') {
        onStatus?.(payload.message);
      } else if (eventType === 'tool_call') {
        onToolCall?.(payload.message);
      } else if (eventType === 'error') {
        throw new Error(payload.message || 'Error procesando consulta');
      } else if (eventType === 'done') {
        finalResult = payload;
      }
    }
  }

  if (!finalResult) {
    throw new Error('La conexión finalizó sin recibir respuesta del asistente.');
  }
  return finalResult;
}

/**
 * Uploads recorded audio blob to backend for OpenAI transcription + token quota accounting.
 */
export async function transcribeAudioBlob({
  token,
  sessionId,
  targetTenantId,
  blob,
  durationSec,
}) {
  const mimeType = (blob?.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': mimeType,
    'X-Session-Id': sessionId || 'voice-session',
    'X-Audio-Duration': String(Math.max(1, Math.round(durationSec || 1))),
  };
  if (targetTenantId) {
    headers['X-Target-Tenant-Id'] = String(targetTenantId);
  }

  const res = await fetch(`${API_BASE}/chat/transcribe`, {
    method: 'POST',
    headers,
    body: blob,
  });
  return parseJson(res);
}

/* ================= ADMIN API ================= */

export async function adminFetchStats(token) {
  const res = await fetch(`${API_BASE}/admin/stats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJson(res);
}

export async function adminListTenants(token) {
  const res = await fetch(`${API_BASE}/admin/tenants`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJson(res);
}

export async function adminCreateTenant(token, payload) {
  const res = await fetch(`${API_BASE}/admin/tenants`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function adminUpdateTenant(token, id, payload) {
  const res = await fetch(`${API_BASE}/admin/tenants/${id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function adminDeleteTenant(token, id) {
  const res = await fetch(`${API_BASE}/admin/tenants/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJson(res);
}

export async function adminResetTenantQuota(token, id) {
  const res = await fetch(`${API_BASE}/admin/tenants/${id}/reset-quota`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ includeCompanyPool: true }),
  });
  return parseJson(res);
}

export async function adminFetchAuditLogs(token, limit = 100) {
  const res = await fetch(`${API_BASE}/admin/audit-logs?limit=${limit}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJson(res);
}

export async function adminImportTenantsCsv(token, csv) {
  const res = await fetch(`${API_BASE}/admin/tenants/import-csv`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ csv }),
  });
  return parseJson(res);
}
