import React, { useEffect, useRef, useState } from 'react';
import { Plus, RefreshCw, RotateCcw, Trash2, Edit3, Upload } from 'lucide-react';
import {
  adminCreateTenant,
  adminDeleteTenant,
  adminFetchAuditLogs,
  adminFetchStats,
  adminImportTenantsCsv,
  adminListTenants,
  adminResetTenantQuota,
  adminUpdateTenant,
} from '../lib/api.js';

const EMPTY_FORM = {
  username: '',
  password: '',
  role: 'user',
  company_name: '',
  odoo_url: '',
  odoo_version: '18',
  mcp_endpoint: '',
  mcp_token: '',
  llm_model: '',
  llm_base_url: '',
  custom_instructions: '',
  custom_prompt: '',
  active: true,
  shared_pool: true,
  billing_cutoff_day: 1,
  token_limit: 1000000,
};

export function AdminPanel({ token }) {
  const [tab, setTab] = useState('tenants');
  const [stats, setStats] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [importMsg, setImportMsg] = useState('');
  const csvInputRef = useRef(null);

  async function handleCsvFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setImportMsg('');
    try {
      const text = await file.text();
      const res = await adminImportTenantsCsv(token, text);
      setImportMsg(
        `✅ Importados ${res.importedCount} tenant(s)` +
          (res.errors?.length ? ` (${res.errors.length} advertencia(s))` : '')
      );
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      e.target.value = '';
    }
  }

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [sRes, tRes, lRes] = await Promise.all([
        adminFetchStats(token),
        adminListTenants(token),
        adminFetchAuditLogs(token, 100),
      ]);
      setStats(sRes.stats);
      setTenants(tRes.tenants || []);
      setLogs(lRes.logs || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [token]);

  function openCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }

  function openEdit(t) {
    setEditingId(t.id);
    setForm({
      username: t.username,
      password: '',
      role: t.role,
      company_name: t.company_name,
      odoo_url: t.odoo_url || '',
      odoo_version: t.odoo_version || '18',
      mcp_endpoint: t.mcp_endpoint || '',
      mcp_token: '',
      llm_model: t.llm_model || '',
      llm_base_url: t.llm_base_url || '',
      custom_instructions: t.custom_instructions || '',
      custom_prompt: t.custom_prompt || '',
      active: Boolean(t.active),
      shared_pool: Boolean(t.shared_pool),
      billing_cutoff_day: t.billing_cutoff_day || 1,
      token_limit: t.token_limit || 0,
    });
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        billing_cutoff_day: Number(form.billing_cutoff_day || 1),
        token_limit: Number(form.token_limit || 0),
      };
      if (editingId) {
        if (!payload.password) delete payload.password;
        if (!payload.mcp_token) delete payload.mcp_token;
        await adminUpdateTenant(token, editingId, payload);
      } else {
        await adminCreateTenant(token, payload);
      }
      setModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleResetQuota(t) {
    if (!window.confirm(`¿Reiniciar el contador de tokens de "${t.username}" (${t.company_name})?`)) {
      return;
    }
    try {
      await adminResetTenantQuota(token, t.id);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDelete(t) {
    if (!window.confirm(`¿Eliminar permanentemente el usuario "${t.username}"?`)) return;
    try {
      await adminDeleteTenant(token, t.id);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="admin-panel">
      {stats && (
        <div className="admin-stats-grid">
          <div className="stat-card">
            <div className="stat-card-label">Usuarios Activos / Total</div>
            <div className="stat-card-value">
              {stats.active_tenants} / {stats.total_tenants}
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-card-label">Empresas Odoo</div>
            <div className="stat-card-value">{stats.total_companies}</div>
          </div>
          <div className="stat-card">
            <div className="stat-card-label">Consultas (30 días)</div>
            <div className="stat-card-value">
              {Number(stats.total_queries || 0).toLocaleString('es-CO')}
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-card-label">Tokens Mes Acumulados</div>
            <div className="stat-card-value">
              {Number(stats.total_monthly_tokens || 0).toLocaleString('es-CO')}
            </div>
          </div>
        </div>
      )}

      <div className="admin-toolbar">
        <div className="admin-tabs">
          <button
            type="button"
            className={`btn-action ${tab === 'tenants' ? 'active' : ''}`}
            onClick={() => setTab('tenants')}
          >
            👥 Tenants & Odoo ({tenants.length})
          </button>
          <button
            type="button"
            className={`btn-action ${tab === 'audit' ? 'active' : ''}`}
            onClick={() => setTab('audit')}
          >
            📊 Auditoría de Tokens ({logs.length})
          </button>
          <button
            type="button"
            className={`btn-action ${tab === 'mcp_guide' ? 'active' : ''}`}
            onClick={() => setTab('mcp_guide')}
          >
            🔑 Guía Permisos MCP Odoo
          </button>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={handleCsvFileChange}
          />
          <button
            type="button"
            className="btn-action"
            onClick={() => csvInputRef.current?.click()}
            disabled={loading}
          >
            <Upload size={14} /> Importar CSV
          </button>
          <button type="button" className="btn-action" onClick={loadAll} disabled={loading}>
            <RefreshCw size={14} /> Actualizar
          </button>
          <button type="button" className="btn-upgrade" style={{ border: 'none', cursor: 'pointer' }} onClick={openCreate}>
            <Plus size={14} /> Nuevo Usuario / Tenant
          </button>
        </div>
      </div>

      {importMsg && (
        <div
          style={{
            padding: '0.65rem 1rem',
            borderRadius: 8,
            background: 'rgba(16, 185, 129, 0.16)',
            border: '1px solid rgba(16, 185, 129, 0.4)',
            color: '#a7f3d0',
            fontSize: '0.82rem',
          }}
        >
          {importMsg}
        </div>
      )}
      {error && <div className="error-msg">{error}</div>}

      {tab === 'tenants' ? (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Empresa / Odoo</th>
                <th>MCP</th>
                <th>Pool / Corte</th>
                <th>Consumo Mes</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {tenants.map((t) => (
                <tr key={t.id}>
                  <td>
                    <strong>{t.username}</strong>{' '}
                    {t.role === 'admin' && <span className="badge badge-orange">ADMIN</span>}
                  </td>
                  <td>
                    <div>{t.company_name}</div>
                    <div style={{ fontSize: '0.72rem', color: '#cbbec8' }}>
                      Odoo {t.odoo_version} • {t.odoo_url || 'Sin URL'}
                    </div>
                  </td>
                  <td>
                    {t.mcp_endpoint ? (
                      <span className="badge badge-green">Configurado</span>
                    ) : (
                      <span className="badge badge-red">Sin MCP</span>
                    )}
                  </td>
                  <td>
                    <div>{t.shared_pool ? 'Compartido' : 'Individual'}</div>
                    <div style={{ fontSize: '0.72rem', color: '#cbbec8' }}>
                      Día {t.billing_cutoff_day} (Próx: {t.next_reset_date})
                    </div>
                  </td>
                  <td>
                    <div>
                      <strong>{Number(t.total_tokens).toLocaleString('es-CO')}</strong> /{' '}
                      {t.token_limit > 0
                        ? Number(t.token_limit).toLocaleString('es-CO')
                        : 'Ilimitado'}
                    </div>
                    <div style={{ fontSize: '0.71rem', color: '#cbbec8' }}>
                      Indiv: {Number(t.user_tokens).toLocaleString('es-CO')} tk
                    </div>
                  </td>
                  <td>
                    <span className={`badge ${t.active ? 'badge-green' : 'badge-red'}`}>
                      {t.active ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '0.35rem' }}>
                      <button type="button" className="btn-action" onClick={() => openEdit(t)} title="Editar">
                        <Edit3 size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn-action"
                        onClick={() => handleResetQuota(t)}
                        title="Reiniciar cuota mensual"
                      >
                        <RotateCcw size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn-action"
                        onClick={() => handleDelete(t)}
                        title="Eliminar"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'audit' ? (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Usuario</th>
                <th>Empresa</th>
                <th>Pregunta (Sin respuesta IA)</th>
                <th>Modelo / Iter.</th>
                <th>Tokens</th>
                <th>Tiempo</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {new Date(l.created_at).toLocaleString('es-CO')}
                  </td>
                  <td>{l.username}</td>
                  <td>{l.company_name}</td>
                  <td style={{ maxWidth: 320 }}>{l.user_message}</td>
                  <td>
                    {l.llm_model} ({l.llm_iterations} it / {l.tool_calls_count} mcp)
                  </td>
                  <td>
                    <strong>{Number(l.total_tokens).toLocaleString('es-CO')}</strong>
                    <div style={{ fontSize: '0.7rem', color: '#cbbec8' }}>
                      P:{l.prompt_tokens} / C:{l.completion_tokens}
                    </div>
                  </td>
                  <td>{((l.duration_ms || 0) / 1000).toFixed(1)}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="admin-table-wrap" style={{ padding: '1rem 1.25rem' }}>
          <h3 style={{ color: '#E17726', fontSize: '0.95rem', marginBottom: '0.4rem' }}>
            Matriz de Modelos y Permisos MCP en Odoo para Consultas + Ejecución de Órdenes
          </h3>
          <p style={{ fontSize: '0.79rem', color: '#dfd6dd', marginBottom: '0.85rem' }}>
            Para que los usuarios puedan ejecutar movimientos desde el chat (cotizaciones, facturas,
            envíos de correo, pagos, proyectos, tareas y hojas de horas), habilita estos modelos y
            permisos en el módulo MCP de cada instancia Odoo:
          </p>
          <table className="admin-table">
            <thead>
              <tr>
                <th>Proceso Operativo</th>
                <th>Modelos Técnicos Odoo</th>
                <th>Permisos CRUD</th>
                <th>Allow Method Calls</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Contactos y CRM</strong></td>
                <td><code>res.partner</code>, <code>crm.lead</code></td>
                <td><code>read, create, write</code></td>
                <td><code>crm.lead</code> (para <code>action_set_won</code>)</td>
              </tr>
              <tr>
                <td><strong>Cotizaciones y Pedidos de Venta</strong></td>
                <td><code>sale.order</code>, <code>sale.order.line</code>, <code>product.product</code></td>
                <td><code>sale.order</code>/<code>line</code>: <code>read, create, write</code> | <code>product.product</code>: <code>read</code></td>
                <td><code>sale.order</code> (para <code>action_confirm</code>, <code>action_cancel</code>)</td>
              </tr>
              <tr>
                <td><strong>Facturación y Notas Crédito</strong></td>
                <td><code>account.move</code>, <code>account.move.line</code>, <code>account.journal</code></td>
                <td><code>account.move</code>: <code>read, create, write</code> | <code>line</code>/<code>journal</code>: <code>read</code></td>
                <td><code>account.move</code> (para <code>action_post</code>)</td>
              </tr>
              <tr>
                <td><strong>Envío de Facturas / Cotizaciones por Email</strong></td>
                <td><code>mail.template</code> (con PDF adjunto) o chatter en <code>account.move</code>/<code>sale.order</code></td>
                <td><code>mail.template</code>: <code>read</code> | documento: <code>write</code></td>
                <td><code>mail.template</code> (para <code>send_mail</code>)</td>
              </tr>
              <tr>
                <td><strong>Pagos, Recibos de Caja y Conciliación</strong></td>
                <td><code>account.payment</code>, <code>account.partial.reconcile</code>, <code>account.bank.statement.line</code></td>
                <td><code>payment</code>: <code>read, create, write</code> | <code>partial.reconcile</code>: <code>read, create</code> | <code>statement.line</code>: <code>read, write</code></td>
                <td><code>account.payment</code> (para <code>action_post</code>)</td>
              </tr>
              <tr>
                <td><strong>Proyectos, Tareas y Hojas de Horas</strong></td>
                <td><code>project.project</code>, <code>project.task</code>, <code>account.analytic.line</code>, <code>hr.employee</code></td>
                <td><code>project</code>/<code>task</code>/<code>analytic.line</code>: <code>read, create, write</code> | <code>hr.employee</code>: <code>read</code></td>
                <td>No requerido (usa CRUD directo)</td>
              </tr>
              <tr>
                <td><strong>Compras, Inventarios y Fabricación</strong></td>
                <td><code>purchase.order</code>, <code>stock.picking</code>, <code>stock.quant</code>, <code>mrp.production</code></td>
                <td><code>read, create, write</code></td>
                <td><code>purchase.order</code> (<code>button_confirm</code>), <code>mrp.production</code> (<code>action_confirm</code>)</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && (
        <div className="modal-overlay">
          <div className="modal-box">
            <div className="modal-header">
              <h2>{editingId ? `Editar Tenant: ${form.username}` : 'Crear Nuevo Usuario / Tenant'}</h2>
              <button type="button" className="btn-close-modal" onClick={() => setModalOpen(false)}>
                &times;
              </button>
            </div>
            <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div className="modal-body">
                <div className="form-grid-2">
                  <div className="form-group">
                    <label>Usuario *</label>
                    <input
                      value={form.username}
                      onChange={(e) => setForm({ ...form, username: e.target.value })}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>{editingId ? 'Nueva Contraseña (opcional)' : 'Contraseña *'}</label>
                    <input
                      type="password"
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      required={!editingId}
                      placeholder={editingId ? 'Dejar vacío para no cambiar' : 'Mín. 6 caracteres'}
                    />
                  </div>
                  <div className="form-group">
                    <label>Empresa *</label>
                    <input
                      value={form.company_name}
                      onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Rol</label>
                    <select
                      value={form.role}
                      onChange={(e) => setForm({ ...form, role: e.target.value })}
                    >
                      <option value="user">Usuario</option>
                      <option value="admin">Administrador</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>URL de Odoo</label>
                    <input
                      value={form.odoo_url}
                      onChange={(e) => setForm({ ...form, odoo_url: e.target.value })}
                      placeholder="https://cliente.solucionesos.com"
                    />
                  </div>
                  <div className="form-group">
                    <label>Versión Odoo</label>
                    <select
                      value={form.odoo_version}
                      onChange={(e) => setForm({ ...form, odoo_version: e.target.value })}
                    >
                      <option value="19">Odoo 19</option>
                      <option value="18">Odoo 18</option>
                      <option value="17">Odoo 17</option>
                      <option value="16">Odoo 16</option>
                      <option value="15">Odoo 15</option>
                      <option value="14">Odoo 14</option>
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label>Endpoint MCP de Odoo</label>
                  <input
                    value={form.mcp_endpoint}
                    onChange={(e) => setForm({ ...form, mcp_endpoint: e.target.value })}
                    placeholder="https://cliente.solucionesos.com/mcp"
                  />
                </div>

                <div className="form-grid-2">
                  <div className="form-group">
                    <label>Token Bearer MCP {editingId ? '(opcional para actualizar)' : '(opcional)'}</label>
                    <input
                      type="password"
                      value={form.mcp_token}
                      onChange={(e) => setForm({ ...form, mcp_token: e.target.value })}
                      placeholder="Vacío usa el token por defecto del servidor"
                    />
                  </div>
                  <div className="form-group">
                    <label>Límite Mensual de Tokens (0 = Ilimitado)</label>
                    <input
                      type="number"
                      min="0"
                      value={form.token_limit}
                      onChange={(e) => setForm({ ...form, token_limit: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Día de Corte Mensual (1-31)</label>
                    <input
                      type="number"
                      min="1"
                      max="31"
                      value={form.billing_cutoff_day}
                      onChange={(e) => setForm({ ...form, billing_cutoff_day: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Modelo LLM (vacío = default)</label>
                    <input
                      value={form.llm_model}
                      onChange={(e) => setForm({ ...form, llm_model: e.target.value })}
                      placeholder="gpt-4.1-mini, gpt-4o, qwen2.5-14b, etc."
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label>LLM Base URL (opcional, ej. LM Studio / Ollama)</label>
                  <input
                    value={form.llm_base_url}
                    onChange={(e) => setForm({ ...form, llm_base_url: e.target.value })}
                    placeholder="http://host.docker.internal:1234/v1"
                  />
                </div>

                <div className="form-group">
                  <label>Instrucciones Personalizadas de la Empresa (se añaden al prompt base)</label>
                  <textarea
                    rows={3}
                    value={form.custom_instructions}
                    onChange={(e) => setForm({ ...form, custom_instructions: e.target.value })}
                    placeholder="Ej. Mostrar precios en COP con IVA incluido..."
                  />
                </div>

                <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.5rem' }}>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={form.active}
                      onChange={(e) => setForm({ ...form, active: e.target.checked })}
                    />
                    Usuario Activo
                  </label>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={form.shared_pool}
                      onChange={(e) => setForm({ ...form, shared_pool: e.target.checked })}
                    />
                    Bolsa de Tokens Compartida por Empresa
                  </label>
                </div>
              </div>

              <div className="modal-footer">
                <button type="button" className="btn-logout" onClick={() => setModalOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn-modal-accept" disabled={saving}>
                  {saving ? 'Guardando...' : 'Guardar Tenant'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
