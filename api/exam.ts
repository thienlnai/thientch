import { getTursoClient, executeWithRetry } from './_turso.js';

/**
 * =========================================================================
 * API ROUTE: LẤY CHI TIẾT ĐỀ THI & CÂU HỎI + KIỂM TRA CẬP NHẬT DELTA (0 ROW READ KHI KHÔNG ĐỔI)
 * =========================================================================
 * 1. GET /api/exam?id=<examId>
 *    - Single query LEFT JOIN + fallback questionIds (hỗ trợ đề thi gộp).
 *    - In-Memory Server Cache 15 phút: 0 Row Read Turso cho mọi lượt đọc tiếp theo.
 * 2. GET /api/exam?mode=delta&since=<ISO>
 *    - Dùng Index idx_exams_updatedAt (WHERE updatedAt > ?):
 *      Khi không có đề thi nào được sửa, Turso đọc ĐÚNG 0 ROW!
 *    - Kèm Server RAM cache 4 giây để hàng trăm học sinh dùng chung 1 lượt kiểm tra.
 * 3. POST /api/exam (action: 'invalidate' | 'delete')
 *    - Xóa cache đề thi ngay lập tức khi giáo viên lưu chỉnh sửa hoặc xóa đề.
 */

interface CachedExamEntry {
  data: any;
  cachedAt: number;
  etag: string;
}

interface DeltaCacheEntry {
  since: string;
  checkedAt: number;
  exams: any[];
}

interface VersionCacheEntry {
  updatedAt: string;
  checkedAt: number;
}

const serverExamCache = new Map<string, CachedExamEntry>();
const versionCache = new Map<string, VersionCacheEntry>();
const deletedExamLog: Array<{ id: string; deletedAt: string }> = [];
let deltaCache: DeltaCacheEntry | null = null;

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 phút
const DELTA_CACHE_TTL_MS = 3000; // 3 giây gộp request đồng thời giữa các máy
const VERSION_CACHE_TTL_MS = 3000; // 3 giây kiểm tra phiên bản 1 đề thi

const parseJson = (val: any, fallback: any = []) => {
  if (!val) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return val;
};

function normalizeExamMetaRow(r: any) {
  const classIds = parseJson(r.classIds ?? r.class_ids, []);
  const questionIds = parseJson(r.questionIds ?? r.question_ids, []);
  let targetGrades = parseJson(r.targetGrades ?? r.target_grades, []);
  if (!Array.isArray(targetGrades)) targetGrades = [];
  if (targetGrades.length === 0 && r.grade) {
    targetGrades = [String(r.grade).trim()];
  }

  return {
    id: String(r.id || ''),
    title: String(r.title || ''),
    description: String(r.description || ''),
    subject: String(r.subject || 'Công nghệ Thông tin'),
    grade: String(r.grade || 'Khối 12'),
    targetGrades,
    creatorId: String(r.creatorId ?? r.creator_id ?? ''),
    creatorName: String(r.creatorName ?? r.creator_name ?? ''),
    classIds: Array.isArray(classIds) ? classIds : [],
    durationMinutes: Number(r.durationMinutes ?? r.duration_minutes ?? 45),
    totalScore: Number(r.totalScore ?? r.total_score ?? 1000),
    passingScore: Number(r.passingScore ?? r.passing_score ?? 950),
    requiredPassCount: Math.max(1, Number(r.requiredPassCount ?? r.required_pass_count ?? 1)),
    status: String(r.status || 'published'),
    allowReviewAnswers: Boolean(r.allowReviewAnswers ?? r.allow_review_answers ?? 1),
    isPracticeTest: Boolean(r.isPracticeTest ?? r.is_practice_test ?? 0),
    practiceRandomCount: Number(r.practiceRandomCount ?? r.practice_random_count ?? 0),
    totalQuestions: Number(r.totalQuestions ?? r.total_questions ?? questionIds.length ?? 0),
    questionIds: Array.isArray(questionIds) ? questionIds : [],
    createdAt: String(r.createdAt ?? r.created_at ?? new Date().toISOString()),
    updatedAt: String(r.updatedAt ?? r.updated_at ?? new Date().toISOString()),
  };
}

function mapQuestionRow(r: any, fallbackExamId: string, isBankRow = false) {
  const resolvedExamId = String(r.examId ?? r.q_examId ?? r.exam_id ?? r.sourceExamId ?? r.source_exam_id ?? fallbackExamId);
  const qType = String(r.type ?? r.q_type ?? 'single_choice');
  const mediaType = String(r.mediaType ?? r.q_mediaType ?? r.media_type ?? 'none');
  const mediaUrl = (r.mediaUrl ?? r.q_mediaUrl ?? r.media_url) || undefined;
  const explanation = (r.explanation ?? r.q_explanation) || undefined;
  const correctOptionId = (r.correctOptionId ?? r.q_correctOptionId ?? r.correct_option_id) || undefined;
  const hotspotImageUrl = (r.hotspotImageUrl ?? r.q_hotspotImageUrl ?? r.hotspot_image_url) || undefined;
  const fillBlankTemplate = (r.fillBlankTemplate ?? r.q_fillBlankTemplate ?? r.fill_blank_template) || undefined;

  const options = parseJson(r.options ?? r.q_options, []);
  const correctOptionIds = parseJson(r.correctOptionIds ?? r.q_correctOptionIds ?? r.correct_option_ids, []);
  const matchingPairs = parseJson(r.matchingPairs ?? r.q_matchingPairs ?? r.matching_pairs, []);
  const shuffledRightPairs = parseJson(r.shuffledRightPairs ?? r.q_shuffledRightPairs ?? r.shuffled_right_pairs, []);
  const orderingItems = parseJson(r.orderingItems ?? r.q_orderingItems ?? r.ordering_items, []);
  const tfStatements = parseJson(r.tfStatements ?? r.q_tfStatements ?? r.tf_statements, []);
  const shuffledTfColumns = parseJson(r.shuffledTfColumns ?? r.q_shuffledTfColumns ?? r.shuffled_tf_columns, []);
  const hotspotRegions = parseJson(r.hotspotRegions ?? r.q_hotspotRegions ?? r.hotspot_regions, []);
  const fillBlankItems = parseJson(r.fillBlankItems ?? r.q_fillBlankItems ?? r.fill_blank_items, []);

  // Lược bỏ các mảng rỗng/field mặc định không dùng tới để giảm 50-65% dung lượng JSON cho đề 200-500 câu
  const mapped: any = {
    id: String(r.id ?? r.q_id),
    examId: resolvedExamId,
    orderIndex: Number(r.orderIndex ?? r.q_orderIndex ?? r.order_index ?? 0),
    type: qType,
    title: String(r.title ?? r.q_title ?? ''),
    mediaType,
  };

  if (mediaUrl && mediaType !== 'none') mapped.mediaUrl = mediaUrl;
  if (explanation) mapped.explanation = explanation;
  if (Array.isArray(options) && options.length > 0) mapped.options = options;
  if (correctOptionId) mapped.correctOptionId = correctOptionId;
  if (Array.isArray(correctOptionIds) && correctOptionIds.length > 0) mapped.correctOptionIds = correctOptionIds;
  if (Array.isArray(matchingPairs) && matchingPairs.length > 0) mapped.matchingPairs = matchingPairs;
  if (Array.isArray(shuffledRightPairs) && shuffledRightPairs.length > 0) mapped.shuffledRightPairs = shuffledRightPairs;
  if (Array.isArray(orderingItems) && orderingItems.length > 0) mapped.orderingItems = orderingItems;
  if (qType === 'true_false') {
    mapped.trueLabel = String(r.trueLabel ?? r.q_trueLabel ?? r.true_label ?? 'Đúng');
    mapped.falseLabel = String(r.falseLabel ?? r.q_falseLabel ?? r.false_label ?? 'Sai');
    if (Array.isArray(tfStatements) && tfStatements.length > 0) mapped.tfStatements = tfStatements;
    if (Array.isArray(shuffledTfColumns) && shuffledTfColumns.length > 0) mapped.shuffledTfColumns = shuffledTfColumns;
  } else {
    if (Array.isArray(tfStatements) && tfStatements.length > 0) mapped.tfStatements = tfStatements;
  }
  if (hotspotImageUrl) mapped.hotspotImageUrl = hotspotImageUrl;
  if (Array.isArray(hotspotRegions) && hotspotRegions.length > 0) mapped.hotspotRegions = hotspotRegions;
  if (fillBlankTemplate) mapped.fillBlankTemplate = fillBlankTemplate;
  if (Array.isArray(fillBlankItems) && fillBlankItems.length > 0) mapped.fillBlankItems = fillBlankItems;
  if (isBankRow) {
    mapped.isFromBank = true;
    if (r.sourceExamId ?? r.source_exam_id) mapped.sourceExamId = r.sourceExamId ?? r.source_exam_id;
  }
  const createdAt = r.createdAt ?? r.q_createdAt;
  const updatedAt = r.updatedAt ?? r.q_updatedAt;
  if (createdAt) mapped.createdAt = String(createdAt);
  if (updatedAt) mapped.updatedAt = String(updatedAt);

  return mapped;
}

export function clearServerExamCache(examId?: string) {
  deltaCache = null;
  if (examId) {
    serverExamCache.delete(examId);
    versionCache.delete(examId);
  } else {
    serverExamCache.clear();
    versionCache.clear();
  }
}

export default async function handler(req: any, res: any) {
  // Hỗ trợ xóa/làm mới cache khi giáo viên cập nhật hoặc xóa đề thi
  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (body?.action === 'invalidate' && body?.examId) {
      clearServerExamCache(body.examId);
      if (body.examData && Array.isArray(body.examData.questions) && body.examData.questions.length > 0) {
        const now = Date.now();
        const etag = `W/"exam_${body.examId}_${body.examData.questions.length}_${body.examData.updatedAt || now}"`;
        serverExamCache.set(body.examId, { data: body.examData, cachedAt: now, etag });
        if (body.examData.updatedAt) {
          versionCache.set(body.examId, { updatedAt: body.examData.updatedAt, checkedAt: now });
        }
      } else if (body.updatedAt) {
        versionCache.set(body.examId, { updatedAt: String(body.updatedAt), checkedAt: Date.now() });
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ success: true, message: `Đã làm mới cache đề thi ${body.examId}` });
    }
    if (body?.action === 'delete' && body?.examId) {
      const ids: string[] = Array.isArray(body.examIds) ? body.examIds : [String(body.examId)];
      const deletedAt = new Date().toISOString();
      ids.forEach((id) => {
        clearServerExamCache(id);
        deletedExamLog.push({ id, deletedAt });
      });
      if (deletedExamLog.length > 100) {
        deletedExamLog.splice(0, deletedExamLog.length - 100);
      }
      return res.status(200).json({ success: true, deleted: ids });
    }
  }

  if (req.method !== 'GET') {
    return res.status(405).json({
      success: false,
      error: 'Method Not Allowed. Vui lòng gửi yêu cầu GET.',
    });
  }

  const mode = String(req.query?.mode || '').trim();
  const forceBypass = req.query?.refresh === '1' || req.query?.force === '1';
  const now = Date.now();

  // =========================================================================
  // CHẾ ĐỘ 1: DELTA CHECK (0 ROW READ KHI KHÔNG CÓ ĐỀ THI NÀO THAY ĐỔI)
  // =========================================================================
  if (mode === 'delta') {
    const since = String(req.query?.since || '').trim();
    const recentDeletedIds = since
      ? deletedExamLog.filter((d) => d.deletedAt > since).map((d) => d.id)
      : [];

    if (!forceBypass && deltaCache && deltaCache.since === since && now - deltaCache.checkedAt < DELTA_CACHE_TTL_MS) {
      res.setHeader('Cache-Control', 'public, s-maxage=3, stale-while-revalidate=2');
      return res.status(200).json({
        success: true,
        exams: deltaCache.exams,
        deletedExamIds: recentDeletedIds,
        source: 'server-delta-cache',
      });
    }

    try {
      const db = getTursoClient();
      const sql = since
        ? `SELECT * FROM exams WHERE updatedAt > ? ORDER BY updatedAt ASC`
        : `SELECT * FROM exams ORDER BY updatedAt DESC LIMIT 50`;
      const args = since ? [since] : [];

      const result = await executeWithRetry(async () => {
        return await db.execute({ sql, args });
      }, 2, 400);

      const updatedExams = (result.rows || []).map(normalizeExamMetaRow);
      updatedExams.forEach((ex) => {
        const existingCached = serverExamCache.get(ex.id);
        if (existingCached && existingCached.data?.updatedAt !== ex.updatedAt) {
          serverExamCache.delete(ex.id);
        }
        versionCache.set(ex.id, { updatedAt: ex.updatedAt, checkedAt: now });
      });

      deltaCache = {
        since,
        checkedAt: now,
        exams: updatedExams,
      };

      res.setHeader(
        'Cache-Control',
        forceBypass ? 'no-store' : 'public, s-maxage=3, stale-while-revalidate=2'
      );
      return res.status(200).json({
        success: true,
        exams: updatedExams,
        deletedExamIds: recentDeletedIds,
        source: 'database-delta',
      });
    } catch (error: any) {
      return res.status(500).json({
        success: false,
        error: error?.message || 'Lỗi kiểm tra cập nhật đề thi',
      });
    }
  }

  const examId = String(req.query?.id || req.url?.split('id=')?.[1]?.split('&')?.[0] || '').trim();

  if (!examId) {
    return res.status(400).json({
      success: false,
      error: 'Thiếu mã đề thi (id parameter is required).',
    });
  }

  // =========================================================================
  // CHẾ ĐỘ 2: KIỂM TRA PHIÊN BẢN 1 ĐỀ THI (1 ROW READ BY PRIMARY KEY)
  // =========================================================================
  if (mode === 'version') {
    const vCached = versionCache.get(examId);
    if (!forceBypass && vCached && now - vCached.checkedAt < VERSION_CACHE_TTL_MS) {
      res.setHeader('Cache-Control', 'public, s-maxage=3, stale-while-revalidate=2');
      return res.status(200).json({
        success: true,
        id: examId,
        updatedAt: vCached.updatedAt,
        source: 'version-cache',
      });
    }

    try {
      const db = getTursoClient();
      const result = await executeWithRetry(async () => {
        return await db.execute({
          sql: `SELECT id, updatedAt FROM exams WHERE id = ? LIMIT 1`,
          args: [examId],
        });
      }, 2, 400);
      const row: any = result.rows?.[0];
      if (!row) {
        return res.status(404).json({ success: false, error: 'Exam not found' });
      }
      const updatedAt = String(row.updatedAt || '');
      const existingCached = serverExamCache.get(examId);
      if (existingCached && existingCached.data?.updatedAt !== updatedAt) {
        serverExamCache.delete(examId);
      }
      versionCache.set(examId, { updatedAt, checkedAt: now });
      res.setHeader(
        'Cache-Control',
        forceBypass ? 'no-store' : 'public, s-maxage=3, stale-while-revalidate=2'
      );
      return res.status(200).json({
        success: true,
        id: examId,
        updatedAt,
        source: 'database-version',
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || 'Lỗi kiểm tra phiên bản' });
    }
  }

  const minVersion = String(req.query?.v || '').trim();
  const cached = serverExamCache.get(examId);
  const isCacheFreshForVersion =
    !minVersion || (cached?.data?.updatedAt && String(cached.data.updatedAt) >= minVersion);

  // 1. KIỂM TRA SERVER IN-MEMORY CACHE (0 LƯỢT ĐỌC TURSO)
  if (!forceBypass && cached && isCacheFreshForVersion && now - cached.cachedAt < CACHE_TTL_MS) {
    const clientEtag = req.headers?.['if-none-match'];
    if (clientEtag && clientEtag === cached.etag) {
      return res.status(304).end();
    }

    res.setHeader(
      'Cache-Control',
      minVersion
        ? 'public, max-age=60, s-maxage=86400, stale-while-revalidate=300'
        : 'no-store, no-cache, must-revalidate'
    );
    res.setHeader('ETag', cached.etag);
    res.setHeader('X-Cache', 'HIT-SERVER-MEMORY');
    return res.status(200).json({
      success: true,
      data: cached.data,
      source: 'cache',
    });
  }

  try {
    const db = getTursoClient();

    /**
     * 2. SINGLE QUERY JOIN DUY NHẤT (CHỐNG N+1 QUERY & DÙNG B-TREE INDEX)
     * - Chỉ quét 1 lần bảng exams bằng Primary Key (e.id = ?)
     * - LEFT JOIN exam_questions bằng Index idx_exam_questions_exam_order (e.id = q.examId)
     */
    const sql = `
      SELECT 
        e.id AS e_id, e.title AS e_title, e.description AS e_description, 
        e.subject AS e_subject, e.grade AS e_grade, e.targetGrades AS e_targetGrades, 
        e.creatorId AS e_creatorId, e.creatorName AS e_creatorName, e.classIds AS e_classIds, 
        e.durationMinutes AS e_durationMinutes, e.totalScore AS e_totalScore, 
        e.passingScore AS e_passingScore, e.requiredPassCount AS e_requiredPassCount, e.status AS e_status, 
        e.allowReviewAnswers AS e_allowReviewAnswers, e.isPracticeTest AS e_isPracticeTest, 
        e.practiceRandomCount AS e_practiceRandomCount, e.totalQuestions AS e_totalQuestions,
        e.questionIds AS e_questionIds,
        e.createdAt AS e_createdAt, e.updatedAt AS e_updatedAt,
        q.id AS q_id, q.examId AS q_examId, q.orderIndex AS q_orderIndex, q.type AS q_type, 
        q.title AS q_title, q.mediaType AS q_mediaType, q.mediaUrl AS q_mediaUrl, 
        q.explanation AS q_explanation, q.correctOptionId AS q_correctOptionId, 
        q.correctOptionIds AS q_correctOptionIds, q.trueLabel AS q_trueLabel, 
        q.falseLabel AS q_falseLabel, q.hotspotImageUrl AS q_hotspotImageUrl, 
        q.fillBlankTemplate AS q_fillBlankTemplate, q.options AS q_options, 
        q.matchingPairs AS q_matchingPairs, q.shuffledRightPairs AS q_shuffledRightPairs, 
        q.orderingItems AS q_orderingItems, q.tfStatements AS q_tfStatements, 
        q.shuffledTfColumns AS q_shuffledTfColumns, q.hotspotRegions AS q_hotspotRegions, 
        q.fillBlankItems AS q_fillBlankItems, q.createdAt AS q_createdAt, q.updatedAt AS q_updatedAt
      FROM exams e
      LEFT JOIN exam_questions q ON e.id = q.examId
      WHERE e.id = ?
      ORDER BY q.orderIndex ASC
    `;

    const result = await executeWithRetry(async () => {
      return await db.execute({ sql, args: [examId] });
    }, 3, 600);

    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: `Không tìm thấy đề thi với ID ${examId}`,
      });
    }

    const firstRow: any = result.rows[0];
    const examQuestionIds: string[] = parseJson(firstRow.e_questionIds, []);

    const examData: any = {
      id: String(firstRow.e_id || examId),
      title: String(firstRow.e_title || ''),
      description: String(firstRow.e_description || ''),
      subject: String(firstRow.e_subject || 'Công nghệ Thông tin'),
      grade: String(firstRow.e_grade || 'Khối 12'),
      targetGrades: parseJson(firstRow.e_targetGrades, []),
      creatorId: String(firstRow.e_creatorId || ''),
      creatorName: String(firstRow.e_creatorName || ''),
      classIds: parseJson(firstRow.e_classIds, []),
      durationMinutes: Number(firstRow.e_durationMinutes ?? 45),
      totalScore: Number(firstRow.e_totalScore ?? 1000),
      passingScore: Number(firstRow.e_passingScore ?? 950),
      requiredPassCount: Math.max(1, Number(firstRow.e_requiredPassCount ?? 1)),
      status: String(firstRow.e_status || 'published'),
      allowReviewAnswers: Boolean(firstRow.e_allowReviewAnswers ?? 1),
      isPracticeTest: Boolean(firstRow.e_isPracticeTest ?? 0),
      practiceRandomCount: Number(firstRow.e_practiceRandomCount ?? 0),
      totalQuestions: Number(firstRow.e_totalQuestions ?? 0),
      questionIds: examQuestionIds,
      createdAt: String(firstRow.e_createdAt || new Date().toISOString()),
      updatedAt: String(firstRow.e_updatedAt || new Date().toISOString()),
      questions: [],
    };

    // Gom toàn bộ câu hỏi từ các dòng JOIN + nạp bổ sung các câu hỏi liên kết từ Ngân hàng/đề gộp qua questionIds
    let questions: any[] = [];
    const seenQIds = new Set<string>();
    const questionsById = new Map<string, any>();

    for (const r of (result.rows as any[])) {
      const qId = r.q_id ? String(r.q_id) : '';
      if (qId && !seenQIds.has(qId)) {
        seenQIds.add(qId);
        const mapped = mapQuestionRow(r, examId);
        questions.push(mapped);
        questionsById.set(qId, mapped);
      }
    }

    if (Array.isArray(examQuestionIds) && examQuestionIds.length > 0) {
      const normalizedIds = examQuestionIds.map((id) => String(id || '').trim()).filter(Boolean);
      const missingIds = normalizedIds.filter((qid) => !questionsById.has(qid));

      if (missingIds.length > 0) {
        try {
          const placeholders = missingIds.map(() => '?').join(',');
          const qRes = await executeWithRetry(async () => {
            return await db.execute({
              sql: `SELECT * FROM exam_questions WHERE id IN (${placeholders})`,
              args: missingIds,
            });
          }, 2, 400);
          (qRes.rows || []).forEach((r: any) => {
            const mapped = mapQuestionRow(r, examId);
            if (mapped.examId && mapped.examId !== examId) {
              (mapped as any).isFromBank = true;
            }
            questionsById.set(String(mapped.id), mapped);
          });
        } catch {}

        const stillMissingIds = missingIds.filter((qid) => !questionsById.has(qid));
        if (stillMissingIds.length > 0) {
          try {
            const placeholders = stillMissingIds.map(() => '?').join(',');
            const bankRes = await executeWithRetry(async () => {
              return await db.execute({
                sql: `SELECT * FROM question_bank WHERE id IN (${placeholders})`,
                args: stillMissingIds,
              });
            }, 2, 400);
            (bankRes.rows || []).forEach((r: any) => {
              const mapped = mapQuestionRow(r, examId, true);
              questionsById.set(String(mapped.id), mapped);
            });
          } catch {}
        }
      }

      const orderedQuestions = normalizedIds.map((qid) => questionsById.get(qid)).filter(Boolean);
      const orderedSet = new Set(orderedQuestions.map((q) => String(q.id)));
      const trailingJoinQuestions = questions.filter((q) => !orderedSet.has(String(q.id)));
      questions = [...orderedQuestions, ...trailingJoinQuestions];
    }

    examData.questions = questions;
    examData.totalQuestions = questions.length || examData.totalQuestions;
    examData.questionIds = questions.length > 0 ? questions.map((q) => q.id) : examQuestionIds;

    // 3. LƯU VÀO SERVER IN-MEMORY CACHE
    const etag = `W/"exam_${examId}_${questions.length}_${examData.updatedAt}"`;
    serverExamCache.set(examId, {
      data: examData,
      cachedAt: now,
      etag,
    });
    versionCache.set(examId, { updatedAt: examData.updatedAt, checkedAt: now });

    res.setHeader(
      'Cache-Control',
      !forceBypass && minVersion && examData.updatedAt >= minVersion
        ? 'public, max-age=60, s-maxage=86400, stale-while-revalidate=300'
        : 'no-store, no-cache, must-revalidate'
    );
    res.setHeader('ETag', etag);
    res.setHeader('X-Cache', 'MISS-SAVED-TO-MEMORY');
    return res.status(200).json({
      success: true,
      data: examData,
      source: 'database',
      questionCount: questions.length,
    });
  } catch (error: any) {
    console.error(`[API /api/exam Error for ${examId}]:`, error);
    return res.status(500).json({
      success: false,
      error: error?.message || 'Lỗi truy vấn đề thi trên máy chủ Turso',
    });
  }
}
