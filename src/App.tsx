/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, Suspense, lazy } from 'react';
import {
  School,
  SchoolClass,
  Student,
  UserAccount,
  Language,
  Exam,
  ExamSubmission,
} from './types/index.ts';
import {
  subscribeSchools,
  subscribeClasses,
  subscribeStudents,
  subscribeUsers,
  subscribeExams,
  subscribeSubmissions,
  getStudentSubmissions,
  fetchStudentContext,
  subscribeTeachersLite,
  releaseUserSession,
  subscribeSessionKick,
} from './services/dbService.ts';
import { testConnection } from './turso.ts';
import { LoginPage } from './components/LoginPage.tsx';
import { TopEdgeSecurityGuard } from './components/TopEdgeSecurityGuard.tsx';

const AdminPortal = lazy(() =>
  import('./components/AdminPortal.tsx').then((m) => ({ default: m.AdminPortal }))
);
const TeacherPortal = lazy(() =>
  import('./components/TeacherPortal.tsx').then((m) => ({ default: m.TeacherPortal }))
);
const StudentPortal = lazy(() =>
  import('./components/StudentPortal.tsx').then((m) => ({ default: m.StudentPortal }))
);

const PortalLoadingFallback = ({ lang }: { lang: Language }) => (
  <div className="min-h-screen w-full bg-slate-950 flex flex-col items-center justify-center gap-3 text-slate-200 font-sans">
    <div className="w-10 h-10 border-4 border-indigo-500/30 border-t-emerald-400 rounded-full animate-spin" />
    <p className="text-sm font-semibold tracking-wide text-slate-300">
      {lang === 'vi' ? 'Đang tải không gian làm việc...' : 'Loading workspace...'}
    </p>
  </div>
);

export default function App() {
  const [lang, setLang] = useState<Language>('vi');

  // Turso SQLite Cloud Real-time Collections (loaded only after authentication)
  const [schools, setSchools] = useState<School[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [submissions, setSubmissions] = useState<ExamSubmission[]>([]);

  // Connectivity
  const [isLiveSync, setIsLiveSync] = useState(false);

  // Current Logged-in State (sessionId kept exclusively in React memory)
  const [currentUserRole, setCurrentUserRole] = useState<'admin' | 'teacher' | 'student' | null>(null);
  const [currentUserData, setCurrentUserData] = useState<UserAccount | Student | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [forcedLogoutNotice, setForcedLogoutNotice] = useState<string | null>(null);

  // Role-scoped data subscriptions: Màn hình đăng nhập không tải trước dữ liệu CSDL nặng
  useEffect(() => {
    if (!currentUserRole || !currentUserData?.id) {
      setSubmissions([]);
      return;
    }

    if (currentUserRole === 'admin' || currentUserRole === 'teacher') {
      testConnection()
        .then((connected) => setIsLiveSync(connected))
        .catch(() => setIsLiveSync(false));

      const unsubSchools = subscribeSchools((data) => setSchools(data));
      const unsubClasses = subscribeClasses((data) => setClasses(data));
      const unsubStudents = subscribeStudents((data) => setStudents(data));
      const unsubUsers = subscribeUsers((data) => setUsers(data));
      const unsubExams = subscribeExams((data) => setExams(data));
      const unsubSubmissions = subscribeSubmissions((data) => setSubmissions(data));

      return () => {
        if (unsubSchools) unsubSchools();
        if (unsubClasses) unsubClasses();
        if (unsubStudents) unsubStudents();
        if (unsubUsers) unsubUsers();
        if (unsubExams) unsubExams();
        if (unsubSubmissions) unsubSubmissions();
      };
    }

    // Học sinh: Chỉ tải đúng trường + lớp của mình, danh sách GV rút gọn, metadata đề thi & bài nộp của bản thân
    let cancelled = false;
    const student = currentUserData as Student;

    fetchStudentContext(student.schoolId, student.classId)
      .then((ctx) => {
        if (cancelled) return;
        setSchools(ctx.school ? [ctx.school] : []);
        setClasses(ctx.studentClass ? [ctx.studentClass] : []);
      })
      .catch(() => {});

    const unsubTeachers = subscribeTeachersLite((data) => setUsers(data));
    const unsubExams = subscribeExams((data) => setExams(data));

    getStudentSubmissions(student.id)
      .then((mySubs) => {
        if (!cancelled) setSubmissions(mySubs);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (unsubTeachers) unsubTeachers();
      if (unsubExams) unsubExams();
    };
  }, [currentUserRole, currentUserData?.id]);

  // Enforce 1 active device per user: auto-logout Device 1 when Device 2 logs in
  useEffect(() => {
    const activeUserId = currentUserData?.id;
    if (!activeUserId || !currentSessionId) return;

    const unsubKick = subscribeSessionKick(activeUserId, currentSessionId, (deviceInfo, reason) => {
      try {
        (navigator as any).keyboard?.unlock?.();
      } catch {}
      try {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
      } catch {}

      const cleanDevice = deviceInfo ? String(deviceInfo).trim() : '';
      const message =
        reason === 'expired'
          ? lang === 'vi'
            ? 'Phiên đăng nhập của bạn đã tự động hết hạn sau 8 giờ sử dụng. Vui lòng đăng nhập lại.'
            : 'Your session automatically expired after 8 hours. Please sign in again.'
          : lang === 'vi'
          ? cleanDevice
            ? `Tài khoản của bạn vừa đăng nhập trên thiết bị khác (${cleanDevice}). Thiết bị này đã tự động đăng xuất để đảm bảo mỗi tài khoản chỉ đăng nhập trên 1 máy duy nhất.`
            : 'Tài khoản của bạn vừa đăng nhập trên một thiết bị khác. Thiết bị này đã tự động đăng xuất để đảm bảo mỗi tài khoản chỉ đăng nhập trên 1 máy duy nhất.'
          : cleanDevice
          ? `Your account just signed in on another device (${cleanDevice}). This session was automatically signed out because only 1 active device is allowed per account.`
          : 'Your account just signed in on another device. This session was automatically signed out because only 1 active device is allowed per account.';

      setForcedLogoutNotice(message);
      setCurrentUserRole(null);
      setCurrentUserData(null);
      setCurrentSessionId(null);
    });

    return () => {
      unsubKick();
    };
  }, [currentUserData?.id, currentSessionId, lang]);

  // Handle Login
  const handleLoginSuccess = (
    role: 'admin' | 'teacher' | 'student',
    userData: UserAccount | Student,
    _remember: boolean,
    sessionId: string
  ) => {
    setForcedLogoutNotice(null);
    setCurrentUserRole(role);
    setCurrentUserData(userData);
    setCurrentSessionId(sessionId);
  };

  // Handle Logout
  const handleLogout = () => {
    if (currentUserData?.id && currentSessionId) {
      releaseUserSession(currentUserData.id, currentSessionId).catch(() => {});
    }
    setCurrentUserRole(null);
    setCurrentUserData(null);
    setCurrentSessionId(null);
  };

  // Render Portals based on Role (Code-split lazy loading)
  if (currentUserRole === 'admin' && currentUserData) {
    return (
      <>
        <TopEdgeSecurityGuard />
        <Suspense fallback={<PortalLoadingFallback lang={lang} />}>
          <AdminPortal
            currentUser={currentUserData as UserAccount}
            onLogout={handleLogout}
            lang={lang}
            schools={schools}
            classes={classes}
            students={students}
            users={users}
            exams={exams}
            submissions={submissions}
            isLiveSync={isLiveSync}
          />
        </Suspense>
      </>
    );
  }

  if (currentUserRole === 'teacher' && currentUserData) {
    return (
      <>
        <TopEdgeSecurityGuard />
        <Suspense fallback={<PortalLoadingFallback lang={lang} />}>
          <TeacherPortal
            teacher={currentUserData as UserAccount}
            classes={classes}
            students={students}
            schools={schools}
            exams={exams}
            submissions={submissions}
            onLogout={handleLogout}
            lang={lang}
          />
        </Suspense>
      </>
    );
  }

  if (currentUserRole === 'student' && currentUserData) {
    const student = currentUserData as Student;
    const currentSchool = schools.find((s) => s.id === student.schoolId);
    const currentClass = classes.find((c) => c.id === student.classId);

    return (
      <>
        <TopEdgeSecurityGuard />
        <Suspense fallback={<PortalLoadingFallback lang={lang} />}>
          <StudentPortal
            student={student}
            school={currentSchool}
            studentClass={currentClass}
            exams={exams}
            submissions={submissions}
            teachers={users.filter((u) => u.role === 'teacher')}
            onLogout={handleLogout}
            lang={lang}
          />
        </Suspense>
      </>
    );
  }

  // Default: Show Login Page immediately (0 DB pre-fetch)
  return (
    <>
      <TopEdgeSecurityGuard />
      <LoginPage
        students={students}
        users={users}
        onLoginSuccess={handleLoginSuccess}
        lang={lang}
        onLanguageChange={(newLang) => setLang(newLang)}
        forcedLogoutNotice={forcedLogoutNotice}
        onClearForcedLogoutNotice={() => setForcedLogoutNotice(null)}
      />
    </>
  );
}
