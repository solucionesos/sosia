import React, { useEffect, useRef, useState } from 'react';
import { LayoutGrid, ChevronRight, Play, Edit3, Zap, BarChart3 } from 'lucide-react';
import { ACTION_CATEGORIES, KPI_ROLES } from '../data/kpiCatalog.js';

export function KpiMenu({ disabled, onSelectPrompt, onPrefillInput }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('kpis'); // 'kpis' | 'actions'
  const [activeRoleId, setActiveRoleId] = useState(KPI_ROLES[0].id);
  const [activeActionCatId, setActiveActionCatId] = useState(ACTION_CATEGORIES[0].id);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    function handleKey(e) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const activeRole = KPI_ROLES.find((r) => r.id === activeRoleId) || KPI_ROLES[0];
  const activeActionCat =
    ACTION_CATEGORIES.find((c) => c.id === activeActionCatId) || ACTION_CATEGORIES[0];

  function handleRunKpi(prompt) {
    setOpen(false);
    onSelectPrompt(prompt);
  }

  function handlePickAction(template) {
    setOpen(false);
    onPrefillInput(template);
  }

  return (
    <div className="kpi-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`btn-kpi-trigger ${open ? 'active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title="Menú de KPIs por Rol y Acciones Operativas en Odoo"
        aria-label="Abrir menú de KPIs y Acciones"
        aria-expanded={open}
      >
        <LayoutGrid size={18} />
        <span className="btn-kpi-label">KPIs / Acciones</span>
      </button>

      {open && (
        <div className="kpi-popover" role="menu">
          <div className="kpi-popover-header">
            <div className="kpi-mode-tabs">
              <button
                type="button"
                className={`kpi-mode-tab ${mode === 'kpis' ? 'active' : ''}`}
                onClick={() => setMode('kpis')}
              >
                <BarChart3 size={14} /> Consultar KPIs
              </button>
              <button
                type="button"
                className={`kpi-mode-tab ${mode === 'actions' ? 'active' : ''}`}
                onClick={() => setMode('actions')}
              >
                <Zap size={14} /> Ejecutar Órdenes
              </button>
            </div>
            <span className="kpi-popover-hint">
              {mode === 'kpis'
                ? 'Clic ejecuta el indicador al instante'
                : 'Clic carga la plantilla editable en el chat'}
            </span>
          </div>

          {mode === 'kpis' ? (
            <div className="kpi-popover-body">
              <div className="kpi-roles-col">
                {KPI_ROLES.map((role) => (
                  <button
                    key={role.id}
                    type="button"
                    className={`kpi-role-item ${role.id === activeRole.id ? 'active' : ''}`}
                    onClick={() => setActiveRoleId(role.id)}
                  >
                    <span className="kpi-role-icon">{role.icon}</span>
                    <span className="kpi-role-text">
                      <strong>{role.name}</strong>
                      <small>{role.description}</small>
                    </span>
                    <ChevronRight size={14} className="kpi-role-arrow" />
                  </button>
                ))}
              </div>

              <div className="kpi-list-col">
                <div className="kpi-list-title">
                  {activeRole.icon} {activeRole.name}
                </div>
                <div className="kpi-items">
                  {activeRole.kpis.map((kpi) => (
                    <button
                      key={kpi.title}
                      type="button"
                      className="kpi-item-btn"
                      onClick={() => handleRunKpi(kpi.prompt)}
                    >
                      <span className="kpi-item-title">{kpi.title}</span>
                      <Play size={13} className="kpi-item-play" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="kpi-popover-body">
              <div className="kpi-roles-col">
                {ACTION_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`kpi-role-item ${cat.id === activeActionCat.id ? 'active' : ''}`}
                    onClick={() => setActiveActionCatId(cat.id)}
                  >
                    <span className="kpi-role-icon">{cat.icon}</span>
                    <span className="kpi-role-text">
                      <strong>{cat.name}</strong>
                      <small>{cat.description}</small>
                    </span>
                    <ChevronRight size={14} className="kpi-role-arrow" />
                  </button>
                ))}
              </div>

              <div className="kpi-list-col">
                <div className="kpi-list-title">
                  {activeActionCat.icon} {activeActionCat.name}
                </div>
                <div className="kpi-items">
                  {activeActionCat.actions.map((act) => (
                    <button
                      key={act.title}
                      type="button"
                      className="kpi-item-btn"
                      onClick={() => handlePickAction(act.template)}
                    >
                      <span className="kpi-item-title">{act.title}</span>
                      <Edit3 size={13} className="kpi-item-play" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
