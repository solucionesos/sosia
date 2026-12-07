export function resolveAudioFileInfo(rawMime = '') {
  const cleanMime = String(rawMime || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (cleanMime.includes('mp4') || cleanMime.includes('m4a') || cleanMime.includes('aac')) {
    return { filename: 'dictado.m4a', mimeType: 'audio/mp4' };
  }
  if (cleanMime.includes('ogg') || cleanMime.includes('opus')) {
    return { filename: 'dictado.ogg', mimeType: 'audio/ogg' };
  }
  if (cleanMime.includes('mpeg') || cleanMime.includes('mp3')) {
    return { filename: 'dictado.mp3', mimeType: 'audio/mpeg' };
  }
  if (cleanMime.includes('wav')) {
    return { filename: 'dictado.wav', mimeType: 'audio/wav' };
  }
  return { filename: 'dictado.webm', mimeType: 'audio/webm' };
}

/**
 * Converts audio dictation duration (and optional OpenAI usage metadata) into
 * cost-equivalent chat tokens so voice usage shares the tenant's monthly token_limit fairly.
 */
export function calculateAudioEquivalentTokens({
  durationSec = 1,
  rawUsage = null,
  tokensPerSecond = 250,
  maxSeconds = 60,
} = {}) {
  const safeRate = Math.max(1, Number(tokensPerSecond) || 250);
  const safeDuration = Math.min(Math.max(1, Number(durationSec) || 1), Math.max(1, Number(maxSeconds) || 60));
  const durationEquivalent = Math.round(safeDuration * safeRate);

  const rawPrompt = Number(rawUsage?.input_tokens ?? rawUsage?.prompt_tokens ?? 0) || 0;
  const rawCompletion = Number(rawUsage?.output_tokens ?? rawUsage?.completion_tokens ?? 0) || 0;
  const rawTotal = Number(rawUsage?.total_tokens ?? rawPrompt + rawCompletion) || 0;

  const totalTokens = Math.max(durationEquivalent, rawTotal);
  const completionTokens = Math.min(totalTokens, rawCompletion || Math.max(10, Math.round(totalTokens * 0.08)));
  const promptTokens = Math.max(0, totalTokens - completionTokens);

  return {
    durationSec: Math.round(safeDuration),
    promptTokens,
    completionTokens,
    totalTokens,
  };
}
