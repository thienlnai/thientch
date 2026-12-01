import crypto from 'crypto';
import { getTursoClient, executeWithRetry } from '../src/lib/turso.ts';

/**
 * =========================================================================
 * API ROUTE: QUẢN LÝ PHIÊN ĐĂNG NHẬP DUY NHẤT (SINGLE ACTIVE SESSION)
 * =========================================================================
 * - Mỗi tài khoản (Admin / Giáo viên / Học sinh) chỉ được phép đăng nhập
 *   trên 1 thiết bị duy nhất tại một thời điểm.
 * - Khi máy thứ 2 đăng nhập cùng tài khoản, sessionId mới ghi đè sessionId cũ
 *   trong bảng `user_sessions` (Primary Key: userId).
 * - Máy thứ 1 kiểm tra qua API sẽ nhận valid = false và tự động đăng xuất.
 * - Tiết kiệm Row Read Turso:
 *   + Truy vấn theo Primary Key (WHERE userId = ? LIMIT 1 -> tối đa 1 row).
 *   + Cache RAM trên server 4 giây để tránh lặp truy vấn liên tiếp.
 */

interface SessionCacheEntry {
  sessionId: string;
  deviceInfo: string;
  updatedAt: string;
  cachedAt: number;
}

const serverSessionCache = new Map<string, SessionCacheEntry>();
const SESSION_CACHE_TTL_MS = 4000;
let sessionTableInitialized = false;

async function ensureUserSessionsTable(db: ReturnType<typeof getTursoClient>) {
  if (sessionTableInitialized) return;
  await executeWithRetry(async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        userId TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        sessionId TEXT NOT NULL,
        deviceInfo TEXT,
        updatedAt TEXT DEFAULT (datetime('now'))
      )
    `);
  }, 2, 300);
  sessionTableInitialized = true;
}

function sanitizeDeviceInfo(rawHeader: any): string {
  const ua = String(rawHeader || '').trim();
  if (!ua) return 'Thiết bị khác';
  if (/Edg\//i.test(ua)) return 'Microsoft Edge';
  if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) return 'Google Chrome';
  if (/Firefox\//i.test(ua)) return 'Mozilla Firefox';
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'Apple Safari';
  return ua.slice(0, 80);
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? (() => {
      try { return JSON.parse(req.body); } catch { return {}; }
    })() : (req.body || {});

    const action = String(body?.action || 'claim').trim();
    const userId = String(body?.userId || '').trim();
    const role = String(body?.role || 'student').trim();

    if (!userId || userId.length > 128) {
      return res.status(400).json({
        success: false,
        error: 'Thiếu hoặc sai định dạng mã người dùng (userId).',
      });
    }

    try {
      const db = getTursoClient();
      await ensureUserSessionsTable(db);

      if (action === 'logout') {
        const sessionId = String(body?.sessionId || '').trim();
        if (!sessionId) {
          return res.status(400).json({ success: false, error: 'Thiếu sessionId.' });
        }

        // Chỉ xóa đúng phiên của máy này, tuyệt đối không xóa nhầm phiên mới của máy khác
        await executeWithRetry(async () => {
          return await db.execute({
            sql: `DELETE FROM user_sessions WHERE userId = ? AND sessionId = ?`,
            args: [userId, sessionId],
          });
        }, 2, 300);

        const cached = serverSessionCache.get(userId);
        if (cached && cached.sessionId === sessionId) {
          serverSessionCache.delete(userId);
        }

        return res.status(200).json({ success: true });
      }

      // action === 'claim': Tạo phiên mới độc quyền và thay thế phiên cũ
      const newSessionId = `sess_${Date.now()}_${crypto.randomBytes(12).toString('hex')}`;
      const nowIso = new Date().toISOString();
      const deviceInfo = sanitizeDeviceInfo(body?.deviceInfo || req.headers?.['user-agent']);

      await executeWithRetry(async () => {
        return await db.execute({
          sql: `
            INSERT INTO user_sessions (userId, role, sessionId, deviceInfo, updatedAt)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(userId) DO UPDATE SET
              role = excluded.role,
              sessionId = excluded.sessionId,
              deviceInfo = excluded.deviceInfo,
              updatedAt = excluded.updatedAt
          `,
          args: [userId, role, newSessionId, deviceInfo, nowIso],
        });
      }, 2, 300);

      serverSessionCache.set(userId, {
        sessionId: newSessionId,
        deviceInfo,
        updatedAt: nowIso,
        cachedAt: Date.now(),
      });

      return res.status(200).json({
        success: true,
        userId,
        sessionId: newSessionId,
        updatedAt: nowIso,
      });
    } catch (err: any) {
      console.warn('[api/session] POST notice:', err?.message || err);
      return res.status(500).json({
        success: false,
        error: 'Không thể cập nhật phiên đăng nhập trên máy chủ.',
      });
    }
  }

  if (req.method === 'GET') {
    const userId = String(req.query?.userId || '').trim();
    const sessionId = String(req.query?.sessionId || '').trim();

    if (!userId || !sessionId) {
      return res.status(400).json({
        success: false,
        valid: true,
        error: 'Thiếu userId hoặc sessionId.',
      });
    }

    const now = Date.now();
    const cached = serverSessionCache.get(userId);
    if (cached && now - cached.cachedAt < SESSION_CACHE_TTL_MS) {
      const isValid = cached.sessionId === sessionId;
      return res.status(200).json({
        success: true,
        valid: isValid,
        deviceInfo: cached.deviceInfo,
        updatedAt: cached.updatedAt,
        source: 'cache',
      });
    }

    try {
      const db = getTursoClient();
      await ensureUserSessionsTable(db);

      const queryRes = await executeWithRetry(async () => {
        return await db.execute({
          sql: `SELECT sessionId, deviceInfo, updatedAt FROM user_sessions WHERE userId = ? LIMIT 1`,
          args: [userId],
        });
      }, 2, 300);

      const row: any = queryRes?.rows?.[0];
      if (!row) {
        // Nếu chưa có bản ghi nào (ví dụ phiên offline hoặc chưa tạo), không ép thoát sai
        return res.status(200).json({
          success: true,
          valid: true,
          missing: true,
        });
      }

      const dbSessionId = String(row.sessionId || '');
      const deviceInfo = String(row.deviceInfo || 'Thiết bị khác');
      const updatedAt = String(row.updatedAt || '');

      serverSessionCache.set(userId, {
        sessionId: dbSessionId,
        deviceInfo,
        updatedAt,
        cachedAt: now,
      });

      return res.status(200).json({
        success: true,
        valid: dbSessionId === sessionId,
        deviceInfo,
        updatedAt,
        source: 'database',
      });
    } catch (err: any) {
      console.warn('[api/session] GET notice:', err?.message || err);
      // Nếu lỗi mạng tạm thời, không đá oan user
      return res.status(200).json({
        success: true,
        valid: true,
        fallback: true,
      });
    }
  }

  return res.status(405).json({
    success: false,
    error: 'Method Not Allowed.',
  });
}
