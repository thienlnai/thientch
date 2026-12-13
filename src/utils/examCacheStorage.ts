import { Exam, ExamQuestion } from '../types/index.ts';

const DB_NAME = 'thientch_exam_cache_db';
const DB_VERSION = 1;
const STORE_EXAMS = 'exams';
const STORE_DRAFTS = 'draft_questions';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_EXAMS)) {
          db.createObjectStore(STORE_EXAMS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
          db.createObjectStore(STORE_DRAFTS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

export async function getIdbCachedExam(examId: string): Promise<{ exam: Exam; timestamp: number } | null> {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_EXAMS, 'readonly');
      const store = tx.objectStore(STORE_EXAMS);
      const req = store.get(examId);
      req.onsuccess = () => {
        const res = req.result;
        if (res && res.exam && Array.isArray(res.exam.questions)) {
          resolve({ exam: res.exam as Exam, timestamp: Number(res.timestamp || 0) });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setIdbCachedExam(examId: string, exam: Exam, timestamp = Date.now()): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_EXAMS, 'readwrite');
      const store = tx.objectStore(STORE_EXAMS);
      store.put({ id: examId, exam, timestamp });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteIdbCachedExam(examId: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_EXAMS, 'readwrite');
      tx.objectStore(STORE_EXAMS).delete(examId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearAllIdbCachedExams(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_EXAMS, 'readwrite');
      tx.objectStore(STORE_EXAMS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getIdbDraftQuestions(
  key: string
): Promise<{ shuffledQuestions: ExamQuestion[]; examUpdatedAt?: string } | null> {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DRAFTS, 'readonly');
      const req = tx.objectStore(STORE_DRAFTS).get(key);
      req.onsuccess = () => {
        const res = req.result;
        if (res && Array.isArray(res.shuffledQuestions)) {
          resolve({ shuffledQuestions: res.shuffledQuestions, examUpdatedAt: res.examUpdatedAt });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setIdbDraftQuestions(
  key: string,
  shuffledQuestions: ExamQuestion[],
  examUpdatedAt?: string
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DRAFTS, 'readwrite');
      tx.objectStore(STORE_DRAFTS).put({
        key,
        shuffledQuestions,
        examUpdatedAt,
        updatedAt: Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteIdbDraftQuestions(key: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DRAFTS, 'readwrite');
      tx.objectStore(STORE_DRAFTS).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
