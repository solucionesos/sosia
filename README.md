# SoSIA — Asistente Gerencial IA Multi-Tenant para Odoo ERP

**SoSIA** es la evolución independiente, contenerizada y lista para producción del workflow `wjAulUJZeyF0Mv2h` (*Odoo AI Chatbot — LM Studio + MCP*) de `bpm.solucionesos.com`, desarrollado para **Soluciones Open Source**.

Conecta a cada empresa cliente con su instancia de **Odoo ERP (v14 a v19)** mediante **Model Context Protocol (MCP)** y modelos de lenguaje compatibles con OpenAI (OpenAI, LM Studio, Ollama, OpenRouter), manteniendo estricto aislamiento multi-tenant, control mensual de cuotas de tokens y cero retención de respuestas de la IA.

---

## Mejoras implementadas frente al workflow n8n original

| Capacidad | Workflow n8n (`wjAulUJZeyF0Mv2h`) | SoSIA (Standalone + Docker) |
|---|---|---|
| **Autenticación y seguridad** | Contraseñas en texto plano en Data Table enviadas en cada mensaje | Hash `bcryptjs` (cost 12), sesiones JWT firmadas, `helmet`, rate limiting |
| **Conteo de tokens** | Webhook secundario con delay de 600 ms consultando API interna de n8n | Conteo exacto **atómico en tiempo real** dentro de la misma petición en PostgreSQL |
| **Bolsa compartida (`shared_pool`)** | 2 actualizaciones separadas en Data Table | Transacción SQL atómica (`BEGIN/COMMIT`) sin condiciones de carrera |
| **Experiencia de chat** | Espera bloqueante sin visibilidad | **Streaming SSE en tiempo real** mostrando qué modelo/herramienta Odoo se consulta, chips de consulta rápida y botón de copiado |
| **Proveedores LLM** | Hardcodeado a `gpt-4o-mini` en OpenAI | Multi-proveedor global y por tenant (**OpenAI, LM Studio, Ollama, OpenRouter**) |
| **Transporte MCP** | Único transporte HTTP | `@modelcontextprotocol/sdk` con **Streamable HTTP + fallback automático a SSE** y token Bearer por tenant |
| **Administración** | Edición manual en Data Table de n8n | **Panel de Administración integrado** (CRUD de tenants, reinicio de cuotas, visor de auditoría de tokens y métricas) |
| **Despliegue** | Dependiente de instancia n8n | **Docker Compose** listo para pruebas locales y despliegue en producción |

---

## Arquitectura

```text
Navegador (React + Vite + Identidad SOS)
        │
        ▼
  Nginx (:8080 -> :80)
   ├── /            -> SPA React estática + Exportación TXT / PDF vectorial
   └── /api/*       -> Backend Node.js + Express (:3001)
                         ├── Auth JWT + bcryptjs + Rate Limiting
                         ├── Agente IA (OpenAI SDK) + Memoria Efímera (50 msgs)
                         ├── Cliente MCP (@modelcontextprotocol/sdk) ──► Odoo ERP (v14..v19)
                         ├── Cron Diario (00:05) de Reinicio por Día de Corte
                         └── PostgreSQL 16 (tenants + token_audit_logs)
```

---

## Inicio Rápido Local con Docker

1. Copia el archivo de variables de entorno y configura tu `LLM_API_KEY` (o URL de LM Studio):
   ```bash
   cp .env.example .env
   ```

2. Levanta todo el stack (PostgreSQL 16 + Backend + Frontend Nginx):
   ```bash
   docker compose up -d --build
   ```

3. Abre el portal en tu navegador:
   - **URL:** `http://localhost:8080`
   - **Usuario inicial (admin):** `admin`
   - **Contraseña inicial:** `SosiaAdmin2026!` *(configurable en `.env`)*

4. Inicia sesión, entra a la pestaña **Admin** en la barra superior y configura tu `mcp_endpoint` de Odoo (y crea los usuarios/tenants de tus clientes).

---

## Despliegue en Producción

1. En tu servidor Linux (Ubuntu/Debian con Docker y Docker Compose):
   ```bash
   git clone https://github.com/solucionesos/sosia.git
   cd sosia
   cp .env.example .env
   nano .env   # Configura POSTGRES_PASSWORD, JWT_SECRET, LLM_API_KEY, SEED_ADMIN_PASSWORD
   ```

2. Inicia en modo producción (enlaza por defecto en `127.0.0.1:8080` para colocar detrás de Nginx/Caddy/Traefik con SSL):
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
   ```

3. Verifica salud de los servicios:
   ```bash
   docker compose ps
   curl http://127.0.0.1:8080/api/health
   ```

---

## Desarrollo sin Docker y Pruebas Unitarias

```bash
# Backend tests (Node.js native test runner)
cd backend
npm install
npm test

# Frontend dev server
cd ../frontend
npm install
npm run dev
```

---

## Soporte — Soluciones Open Source
- **WhatsApp:** +57 305 316 2229
- **Correo:** luis.varon@solucionesos.com
