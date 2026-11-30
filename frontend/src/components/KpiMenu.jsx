import React, { useEffect, useRef, useState } from 'react';
import { LayoutGrid, ChevronRight, Play } from 'lucide-react';
import { KPI_ROLES } from '../data/kpiCatalog.js';

export function KpiMenu({ disabled, onSelectPrompt }) {
  const [open, setOpen] = useState(false);
  const [activeRoleId, setActiveRoleId] = useState(KPI_ROLES[0].id);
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

  function handleRunKpi(prompt) {
    setOpen(false);
    onSelectPrompt(prompt);
  }

  return (
    <div className="kpi-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`btn-kpi-trigger ${open ? 'active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title="Indicadores KPI por Rol"
        aria-label="Abrir menú de KPIs por rol"
        aria-expanded={open}
      >
        <LayoutGrid size={18} />
        <span className="btn-kpi-label">KPIs</span>
      </button>

      {open && (
        <div className="kpi-popover" role="menu">
          <div className="kpi-popover-header">
            <span>📊 Indicadores KPI por Rol</span>
            <span className="kpi-popover-hint">Elige un rol y haz clic para consultar</span>
          </div>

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
        </div>
      )}
    </div>
  );
}
