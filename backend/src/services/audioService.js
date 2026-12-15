import OpenAI from 'openai';
import { toFile } from 'openai/uploads';
import { config } from '../config.js';
import {
  resolveAudioFileInfo,
  calculateAudioEquivalentTokens,
} from '../utils/audioBilling.js';

export { resolveAudioFileInfo, calculateAudioEquivalentTokens };

export async function transcribeAudioBuffer({
  buffer,
  mimeType = 'audio/webm',
  durationSec = 1,
  companyName = '',
}) {
  if (!config.llmApiKey) {
    throw new Error('Falta configurar OPENAI_API_KEY / LLM_API_KEY en el servidor.');
  }

  const startTime = Date.now();
  const client = new OpenAI({
    apiKey: config.llmApiKey,
    baseURL: config.llmBaseUrl,
  });

  const { filename, mimeType: cleanMime } = resolveAudioFileInfo(mimeType);
  const erpContextPrompt = `Dictado en español para asistente ERP Odoo${companyName ? ` de ${companyName}` : ''}: facturas, notas crédito, cotizaciones, pedidos de venta, cartera, pagos, DIAN, NIT, RNC, monedas (COP, USD, DOP, EUR), proyectos, tareas, horas, inventario, manufactura.`;

  const callModel = async (modelName) => {
    const file = await toFile(buffer, filename, { type: cleanMime });
    return client.audio.transcriptions.create({
      file,
      model: modelName,
      language: 'es',
      prompt: erpContextPrompt,
    });
  };

  let usedModel = config.audioTranscribeModel;
  let response;
  try {
    response = await callModel(usedModel);
  } catch (err) {
    if (usedModel !== 'whisper-1' && /model|not found|404/i.test(String(err?.message || ''))) {
      usedModel = 'whisper-1';
      response = await callModel(usedModel);
    } else {
      throw err;
    }
  }

  const text = String(response?.text || '').trim();
  const billing = calculateAudioEquivalentTokens({
    durationSec,
    rawUsage: response?.usage || null,
    tokensPerSecond: config.audioTokensPerSecond,
    maxSeconds: config.audioMaxSeconds,
  });

  return {
    text,
    model: usedModel,
    durationMs: Date.now() - startTime,
    ...billing,
  };
}
