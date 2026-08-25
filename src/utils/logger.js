import { appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
let minLevel = process.env.STOREFORGE_LOG === 'debug' ? 'debug' : 'info';
let journalPath = null;

export function openJournal(file) {
  journalPath = file;
  mkdirSync(dirname(file), { recursive: true });
}

export function setLevel(level) {
  minLevel = level;
}

function emit(level, msg, data) {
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
