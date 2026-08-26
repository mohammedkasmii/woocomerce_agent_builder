import { appendFileSync } from 'node:fs';
import { loadEnv } from './env.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
let currentLevel = null;
let journalPath = null;

function getMinLevel() {
  if (currentLevel) return currentLevel;
  const env = loadEnv();
  return env.STOREFORGE_LOG === 'debug' ? 'debug' : 'info';
}

export function setLevel(level) {
  currentLevel = level;
}

function emit(level, msg, data) {
  const minLevel = getMinLevel();
  const line =
    `[${new Date().toISOString()}] ${level.toUpperCase().padEnd(5)} ${msg}` +
    (data !== undefined ? ` ${JSON.stringify(data)}` : '');
  if (LEVELS[level] >= LEVELS[minLevel]) console.log(line);
  if (journalPath) {
    try {
      appendFileSync(journalPath, line + '\n');
    } catch {
      /* journal write failures must never break the build */
    }
  }
}

export const log = {
  debug: (m, d) => emit('debug', m, d),
  info: (m, d) => emit('info', m, d),
  warn: (m, d) => emit('warn', m, d),
  error: (m, d) => emit('error', m, d)
};
