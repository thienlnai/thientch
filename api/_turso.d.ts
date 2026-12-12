import type { Client } from '@libsql/client/web';

export function sanitizeTursoUrl(rawUrl: string): string;
export function sanitizeTursoToken(rawToken: string): string;
export function createTursoFetch(
  timeoutMs?: number
): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export function getTursoClient(): Client;
export function executeWithRetry<T>(
  operation: () => Promise<T>,
  maxRetries?: number,
  initialDelayMs?: number
): Promise<T>;
