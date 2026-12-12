import { createClient } from '@libsql/client/web';

export function sanitizeTursoUrl(rawUrl) {
  if (!rawUrl) return '';
  let trimmed = String(rawUrl).trim();

  if (/^libsql:\/\//i.test(trimmed)) {
    trimmed = 'https://' + trimmed.slice(9);
  }

  const match = trimmed.match(/https:\/\/[a-z0-9_-]+\.turso\.io/i);
  if (match) {
    return match[0].toLowerCase();
  }

  let cleaned = trimmed.replace(/[()\[\]"']/g, '').trim();
  if (/^libsql:\/\//i.test(cleaned)) {
    cleaned = 'https://' + cleaned.slice(9);
  }
  if (!cleaned.startsWith('https://') && !cleaned.startsWith('http://') && cleaned.includes('.turso.io')) {
    cleaned = 'https://' + cleaned;
  }
  if (cleaned.endsWith('/')) {
    cleaned = cleaned.slice(0, -1);
  }
  return cleaned;
}

export function sanitizeTursoToken(rawToken) {
  if (!rawToken) return '';
  return String(rawToken).trim().replace(/["'\s()]/g, '');
}

function validateTursoCredentials(url, token) {
  return Boolean(
    url &&
      token &&
      url.startsWith('https://') &&
      !url.includes('your-database') &&
      !url.includes('placeholder') &&
      !token.includes('your-turso') &&
      !token.includes('placeholder') &&
      token.length > 15
  );
}

export function createTursoFetch(timeoutMs = 10000) {
  return async (input, init) => {
    let signal;

    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      if (init && init.signal) {
        if (typeof AbortSignal.any === 'function') {
          signal = AbortSignal.any([timeoutSignal, init.signal]);
        } else {
          const controller = new AbortController();
          const onAbort = () => controller.abort();
          timeoutSignal.addEventListener('abort', onAbort);
          init.signal.addEventListener('abort', onAbort);
          signal = controller.signal;
        }
      } else {
        signal = timeoutSignal;
      }
    } else {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      if (init && init.signal) {
        init.signal.addEventListener('abort', () => controller.abort());
      }
      signal = controller.signal;
      signal.addEventListener('abort', () => clearTimeout(timeoutId));
    }

    try {
      return await fetch(input, {
        ...init,
        signal,
      });
    } catch (err) {
      if ((err && (err.name === 'AbortError' || err.name === 'TimeoutError')) || signal.aborted) {
        const timeoutErr = new Error(`Turso request timeout sau ${timeoutMs}ms`);
        timeoutErr.code = 'ETIMEDOUT';
        throw timeoutErr;
      }
      throw err;
    }
  };
}

let tursoSingletonInstance = null;
let currentConfiguredUrl = '';
let currentConfiguredToken = '';

export function getTursoClient() {
  const rawUrl =
    (typeof process !== 'undefined' &&
      process.env &&
      (process.env.TURSO_DATABASE_URL || process.env.VITE_TURSO_DATABASE_URL)) ||
    '';
  const rawToken =
    (typeof process !== 'undefined' &&
      process.env &&
      (process.env.TURSO_AUTH_TOKEN || process.env.VITE_TURSO_AUTH_TOKEN)) ||
    '';

  const cleanUrl = sanitizeTursoUrl(rawUrl);
  const cleanToken = sanitizeTursoToken(rawToken);
  const configured = validateTursoCredentials(cleanUrl, cleanToken);

  const targetUrl = configured ? cleanUrl : 'https://placeholder.turso.io';
  const targetToken = configured ? cleanToken : 'dummy-token';

  if (!tursoSingletonInstance || currentConfiguredUrl !== targetUrl || currentConfiguredToken !== targetToken) {
    currentConfiguredUrl = targetUrl;
    currentConfiguredToken = targetToken;
    tursoSingletonInstance = createClient({
      url: targetUrl,
      authToken: targetToken,
      fetch: createTursoFetch(10000),
    });
  }

  return tursoSingletonInstance;
}

export async function executeWithRetry(operation, maxRetries = 3, initialDelayMs = 600) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const message = String((err && err.message) || err || '').toLowerCase();
      const code = String((err && err.code) || '').toLowerCase();

      const isTransientNetworkError =
        message.includes('econnreset') ||
        message.includes('fetch failed') ||
        message.includes('failed to fetch') ||
        message.includes('timeout') ||
        message.includes('etimedout') ||
        message.includes('abort') ||
        message.includes('network') ||
        message.includes('socket hang up') ||
        message.includes('connection reset') ||
        message.includes('load failed') ||
        message.includes('502') ||
        message.includes('503') ||
        message.includes('504') ||
        code.includes('econnreset') ||
        code.includes('etimedout') ||
        code.includes('enetdown') ||
        code.includes('enetunreach');

      if (attempt < maxRetries && isTransientNetworkError) {
        const delay = initialDelayMs * Math.pow(2, attempt - 1) + Math.random() * 200;
        console.warn(
          `[Turso Retry] Gặp lỗi mạng tạm thời (${message || code}). Tự động thử lại lần ${attempt}/${maxRetries} sau ${Math.round(delay)}ms...`
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}
