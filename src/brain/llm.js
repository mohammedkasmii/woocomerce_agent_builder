import { loadEnv } from '../utils/env.js';
import { log } from '../utils/logger.js';
import { probeOllama, ollamaChat, getOllamaConfig } from './ollama.js';
import { geminiStatus, geminiGenerate } from './gemini.js';

export function getBrainMode() {
  const env = loadEnv();
  return (env.STOREFORGE_BRAIN || 'auto').toLowerCase().trim();
}

export async function brainStatus() {
  const mode = getBrainMode();
  const ollamaProbe = await probeOllama({ timeoutMs: 2000 });
  const gemini = geminiStatus();
  const ollamaCfg = getOllamaConfig();

  if (mode === 'ollama') {
    if (ollamaProbe.ok) {
      return { ok: true, brain: 'ollama', model: ollamaCfg.plannerModel, ollama: ollamaProbe };
    }
    return {
      ok: false,
      brain: 'ollama',
      reason: 'ollama_unreachable',
      error: ollamaProbe.error,
      url: ollamaCfg.url
    };
  }

  if (mode === 'gemini') {
    return { ...gemini, brain: 'gemini' };
  }

  // mode === 'auto'
  if (ollamaProbe.ok) {
    return { ok: true, brain: 'ollama', model: ollamaCfg.plannerModel, ollama: ollamaProbe };
  }
  if (gemini.ok) {
    return { ok: true, brain: 'gemini', model: gemini.model, gemini };
  }

  return {
    ok: false,
    brain: 'auto',
    reason: 'no_available_brain',
    ollamaError: ollamaProbe.error,
    geminiReason: gemini.reason
  };
}

export async function llm(prompt, { json = false, schema = null, temperature, images = [] } = {}) {
  const mode = getBrainMode();
  const ollamaCfg = getOllamaConfig();

  let targetBrain = mode;
  if (mode === 'auto') {
    const probe = await probeOllama({ timeoutMs: 2000 });
    targetBrain = probe.ok ? 'ollama' : 'gemini';
  }

  if (targetBrain === 'ollama') {
    const isVision = images.length > 0;
    const model = isVision ? ollamaCfg.visionModel : ollamaCfg.plannerModel;
    log.info(`[brain:ollama] invoking ${model} (ctx: 8192, schema: ${Boolean(schema && !isVision)})...`);

    try {
      return await ollamaChat({
        prompt,
        model,
        schema: isVision ? null : schema,
        images,
        temperature
      });
    } catch (err) {
      if (mode === 'auto') {
        log.warn(`[brain:ollama] failed (${err.message}); falling back to [brain:gemini]...`);
        return geminiGenerate({ prompt, schema, json, temperature, images });
      }
      throw err;
    }
  }

  // Gemini path
  const gStatus = geminiStatus();
  log.info(`[brain:gemini] invoking ${gStatus.model || 'gemini'}...`);
  return geminiGenerate({ prompt, schema, json, temperature, images });
}
