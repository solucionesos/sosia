import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveAudioFileInfo,
  calculateAudioEquivalentTokens,
} from '../src/utils/audioBilling.js';

describe('Voice Dictation Audio Billing & Format Helpers', () => {
  it('resolves browser audio MIME types to OpenAI-compatible filenames', () => {
    assert.deepEqual(resolveAudioFileInfo('audio/webm;codecs=opus'), {
      filename: 'dictado.webm',
      mimeType: 'audio/webm',
    });
    assert.deepEqual(resolveAudioFileInfo('audio/mp4'), {
      filename: 'dictado.m4a',
      mimeType: 'audio/mp4',
    });
    assert.deepEqual(resolveAudioFileInfo('audio/ogg; codecs=opus'), {
      filename: 'dictado.ogg',
      mimeType: 'audio/ogg',
    });
  });

  it('calculates cost-equivalent tokens clamped to maxSeconds and honors higher OpenAI usage', () => {
    const tenSec = calculateAudioEquivalentTokens({
      durationSec: 10,
      tokensPerSecond: 250,
      maxSeconds: 60,
    });
    assert.equal(tenSec.durationSec, 10);
    assert.equal(tenSec.totalTokens, 2500);
    assert.equal(tenSec.promptTokens + tenSec.completionTokens, 2500);

    const clamped = calculateAudioEquivalentTokens({
      durationSec: 180,
      tokensPerSecond: 250,
      maxSeconds: 60,
    });
    assert.equal(clamped.durationSec, 60);
    assert.equal(clamped.totalTokens, 15000);

    const higherRaw = calculateAudioEquivalentTokens({
      durationSec: 2,
      rawUsage: { input_tokens: 700, output_tokens: 100, total_tokens: 800 },
      tokensPerSecond: 250,
      maxSeconds: 60,
    });
    assert.equal(higherRaw.totalTokens, 800);
    assert.equal(higherRaw.completionTokens, 100);
    assert.equal(higherRaw.promptTokens, 700);
  });
});
