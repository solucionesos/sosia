import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { config } from '../config.js';

/**
 * Connects to a tenant's Odoo MCP server (Streamable HTTP with SSE fallback)
 * and provides OpenAI-compatible tool definitions + tool execution.
 */
export async function createTenantMcpSession(tenant) {
  const endpoint = String(tenant.mcp_endpoint || '').trim();
  if (!endpoint) {
    throw new Error('Este usuario no tiene configurado un endpoint MCP de Odoo.');
  }

  const bearerToken = String(tenant.mcp_token || config.defaultMcpBearerToken || '').trim();
  const headers = bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {};
  const url = new URL(endpoint);

  const client = new Client(
    { name: 'sosia-odoo-agent', version: '1.0.0' },
    { capabilities: {} }
  );

  let connected = false;
  let lastError = null;

  // 1. Try Streamable HTTP transport first (MCP 2025-03-26 standard, also used by n8n MCP Client 1.4)
  try {
    const transport = new StreamableHTTPClientTransport(url, {
      requestInit: { headers },
    });
    await withTimeout(client.connect(transport), config.mcpTimeoutMs, 'MCP StreamableHTTP connect');
    connected = true;
  } catch (err) {
    lastError = err;
  }

  // 2. Fallback to legacy SSE transport if StreamableHTTP fails
  if (!connected) {
    try {
      const sseTransport = new SSEClientTransport(url, {
        requestInit: { headers },
      });
      await withTimeout(client.connect(sseTransport), config.mcpTimeoutMs, 'MCP SSE connect');
      connected = true;
    } catch (sseErr) {
      throw new Error(
        `No se pudo conectar al servidor MCP de Odoo (${endpoint}): ${lastError?.message || sseErr.message}`
      );
    }
  }

  const toolsResponse = await withTimeout(
    client.listTools(),
    config.mcpTimeoutMs,
    'MCP listTools'
  );

  const mcpTools = toolsResponse?.tools || [];
  const openaiTools = mcpTools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || `Odoo MCP tool: ${tool.name}`,
      parameters: normalizeJsonSchema(tool.inputSchema),
    },
  }));

  return {
    tools: openaiTools,
    async callTool(name, args) {
      const result = await withTimeout(
        client.callTool({ name, arguments: args || {} }),
        config.mcpTimeoutMs,
        `MCP callTool(${name})`
      );

      if (Array.isArray(result?.content)) {
        const textParts = result.content.map((c) => {
          if (c.type === 'text') return c.text;
          return JSON.stringify(c);
        });
        return textParts.join('\n');
      }
      return JSON.stringify(result ?? {});
    },
    async close() {
      try {
        await client.close();
      } catch {
        // ignore close errors
      }
    },
  };
}

function normalizeJsonSchema(schema) {
  if (!schema || typeof schema !== 'object') {
    return { type: 'object', properties: {} };
  }
  return {
    type: schema.type || 'object',
    properties: schema.properties || {},
    ...(Array.isArray(schema.required) ? { required: schema.required } : {}),
  };
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timeout (${ms}ms) en ${label}`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}
