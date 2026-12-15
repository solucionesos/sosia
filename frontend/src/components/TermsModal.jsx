import React from 'react';
import { BRAND } from '../config/brand.js';

export function TermsModal({ open, onClose, onAccept }) {
  if (!open) return null;

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="terms-title">
      <div className="modal-box">
        <div className="modal-header">
          <h2 id="terms-title">⚖️ Términos y Condiciones de Uso — Asistente IA Odoo</h2>
          <button type="button" className="btn-close-modal" onClick={onClose} aria-label="Cerrar">
            &times;
          </button>
        </div>

        <div className="modal-body">
          <h3>1. Aceptación del Servicio</h3>
          <p>
            Al acceder y utilizar el <strong>Asistente Gerencial IA para Odoo ({BRAND.appName})</strong>{' '}
            provisto por <strong>{BRAND.companyName}</strong>, el Usuario y la empresa cliente
            aceptan los presentes Términos y Condiciones de Uso.
          </p>

          <h3>2. Modelo de Inteligencia Artificial Empleado</h3>
          <ul>
            <li>
              El Servicio utiliza modelos de lenguaje avanzados (<strong>OpenAI / proveedores
              empresariales configurados</strong>) conectados en tiempo real a la instancia de Odoo
              del Cliente mediante MCP.
            </li>
            <li>
              De acuerdo con las políticas de privacidad de API empresarial, la información
              procesada en las consultas <strong>no se utiliza para entrenar modelos públicos de IA</strong>.
            </li>
          </ul>

          <h3>3. Advertencia sobre Precisión: La IA puede cometer errores</h3>
          <div className="modal-alert">
            <strong>⚠️ Importante:</strong> La Inteligencia Artificial puede cometer errores,
            omisiones o interpretaciones imprecisas de los datos consultados (<em>alucinaciones</em>).
          </div>
          <ul>
            <li>
              Las respuestas, tablas y cálculos tienen carácter exclusivamente{' '}
              <strong>informativo y de apoyo gerencial</strong>.
            </li>
            <li>
              Este asistente <strong>no reemplaza</strong> la verificación directa en los módulos
              oficiales de <strong>Odoo ERP</strong>, ni sustituye reportes contables, fiscales
              (DIAN), financieros o auditorías profesionales.
            </li>
            <li>
              <strong>{BRAND.companyName}</strong> no asume responsabilidad por decisiones
              comerciales, tributarias o administrativas tomadas sin validar previamente la
              información en el ERP.
            </li>
          </ul>

          <h3>4. Borrado Automático del Chat, Cero Retención de Respuestas y Auditoría de Uso</h3>
          <ul>
            <li>
              <strong>No almacenamiento de respuestas de la IA:</strong> No guardamos, almacenamos
              ni retenemos las respuestas generadas por la Inteligencia Artificial ni las tablas o
              cifras extraídas de su Odoo durante la conversación.
            </li>
            <li>
              <strong>Borrado al cerrar el sitio:</strong> El historial de la conversación vive
              únicamente de forma temporal en la pantalla actual del navegador y{' '}
              <strong>
                se borra de forma automática e irreversible cada vez que el Usuario cierra la
                página, recarga el sitio o cierra sesión
              </strong>.
            </li>
            <li>
              <strong>Registro de preguntas para auditoría:</strong> Por motivos exclusivos de{' '}
              <strong>auditoría sobre el uso de la herramienta</strong> y control del plan mensual
              contratado, el sistema almacena únicamente las preguntas realizadas por el Usuario sin
              la respuesta de la IA, junto con el conteo numérico de tokens consumidos.
            </li>
          </ul>

          <h3>5. Descarga de Copias de la Conversación (TXT y PDF)</h3>
          <ul>
            <li>
              Dado que la conversación se elimina al cerrar el sitio, la interfaz incluye en la
              barra superior los botones <strong>📄 TXT</strong> y <strong>📑 PDF</strong> para que
              el Usuario pueda descargar en cualquier momento una copia local de la conversación
              actual en su dispositivo.
            </li>
            <li>
              Es responsabilidad exclusiva del Usuario descargar su copia antes de abandonar la
              página si requiere conservar el registro, así como custodiar los archivos descargados.
            </li>
          </ul>

          <h3>6. Uso de Credenciales, Cuotas de Tokens y Contacto</h3>
          <ul>
            <li>
              El Usuario es responsable de mantener la confidencialidad de sus credenciales de
              acceso asignadas.
            </li>
            <li>
              El servicio está sujeto al cupo mensual de tokens contratado por la empresa y a la
              disponibilidad de conexión del servidor Odoo del Cliente.
            </li>
            <li>
              <strong>Jurisdicción y Soporte (Colombia):</strong> Para soporte técnico o ampliación
              de planes, contáctenos vía WhatsApp al <strong>{BRAND.whatsappDisplay}</strong> o al correo{' '}
              <strong>{BRAND.supportEmail}</strong>.
            </li>
          </ul>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-modal-accept" onClick={onAccept}>
            Entendido y Aceptar
          </button>
        </div>
      </div>
    </div>
  );
}
