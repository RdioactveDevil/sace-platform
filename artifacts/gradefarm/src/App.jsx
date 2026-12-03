import DialogHost from './components/DialogHost'
import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo, Suspense } from 'react'
import { Routes, Route, Navigate, useNavigate, useLocation, useParams, createBrowserRouter, RouterProvider } from 'react-router-dom'
import { Toaster } from 'sonner'
import { supabase } from './lib/supabase'
import { initObservability } from './lib/analytics'
import { notify, notifyError } from './lib/notify'
import { clearPendingInvite, pendingInvite } from './lib/pendingInvite'
import { takePendingCheckout, startCheckout, rememberCheckoutRetry, checkoutRetry } from './lib/pendingCheckout'
import ErrorBoundary from './components/ErrorBoundary'
import { lazyWithReload, reloadForNewVersion } from './lib/chunkReload'
import { emptyBank, storedBank, bankForSubject } from './lib/subjectBank'
import { getProfile, getStruggleMap, signOut, getQuestionsForSubjectTile, getSubscriptions, chooseFreeSubject, updateProfile, hasTutoringAccess, fetchTutoringSessions, fetchUnreadMessageCount, syncCheckout, getFreeQuestionUsage, countFreeQuestion, respondToInvite, fetchMyDiagnostics, prepareDiagnostic } from './lib/db'
import { refreshManagedTopicsCache } from './lib/adminTopics'
import { loadManagedCurriculaTopics, fetchLiveCurricula } from './lib/curriculaDb'
import { THEMES, shellFor, modeOf, paletteById, setActivePalette } from './lib/theme'
import { getLevel, getLevelProgress, rankAccuracy, RANKS } from './lib/engine'
import { Sun, Moon, Lock, Radio, Video, ClipboardList, Check, ChevronsUpDown, Ellipsis, LogOut, UserRound, IdCard, CreditCard, ChevronLeft, ChevronRight, ChevronDown, SquareCheck, MessageSquareText, NotebookPen } from 'lucide-react'
import RankIcon from './components/RankIcon'
import UpgradeSheet, { prefetchUpgrade } from './components/UpgradeSheet'
import { curriculumToSubjectTile, findTileForSubjectString, formatSubjectLabel, subjectHasFeature, writingSubjectFor, subjectAccess, keepSavedSubject, yearFromStage } from './lib/subjects'
import { compareSubjects } from './lib/subjectFilter'
import { signupAsParent, forgetParentSignup } from './lib/oauth'
import { getTopicConfigForSubject } from './lib/topicConfig'
import { filterByFormat } from './lib/questionTypes'
import StudentLessonsScreen, { isJoinable } from './components/StudentLessonsScreen'
import StudentPortalScreen, { PORTAL_PATHS } from './components/StudentPortalScreen'
import PageTips from './components/PageTips'
import ThemeCard from './components/ThemeCard'
import { PAGE_TIPS, tipPageFor, seenTips, markTipsSeen, resetTips } from './lib/pageTips'
import ParentConsentBanner from './components/ParentConsentBanner'
import FamilySwitcher from './components/FamilySwitcher'
import { appZoom } from './lib/appZoom'
import { TUTOR_NAV, ADMIN_NAV, workspaceForPath, sectionForPortalPath, PORTAL_BADGES_EVENT } from './lib/portalNav'
import AdminRoute        from './components/AdminRoute'
import ReviewerRoute     from './components/ReviewerRoute'
import ReviewScreen      from './components/ReviewScreen'
import MocksScreen       from './components/MocksScreen'
import MockResults       from './components/MockResults'
import { isGamsatSubject } from './lib/mockSitting'
import GamsatFeedback from './components/GamsatFeedback'
import TutorRoute        from './components/TutorRoute'
import { applySoundsSetting } from './lib/sounds'
import InfinityLoader from './components/InfinityLoader'

// Vite fires this when a chunk's preloaded dependencies are gone after a
// deploy; reload to pick up the new build instead of erroring.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForNewVersion()) event.preventDefault()
  })
}

// Heavy / route-only screens are lazy-loaded so their dependencies (Excalidraw,
// LiveKit, MathLive, the entire admin bundle, marketing pages, etc.) are split
// out of the initial app bundle and only fetched when the route is visited.
const LandingPage           = lazyWithReload(() => import('./components/LandingPage'))
const FeaturesPage          = lazyWithReload(() => import('./components/FeaturesPage'))
const Year6Page             = lazyWithReload(() => import('./components/Year6Page'))
const ReadinessCheckScreen  = lazyWithReload(() => import('./components/ReadinessCheckScreen'))
const AuthScreen            = lazyWithReload(() => import('./components/AuthScreen'))
const OnboardingScreen      = lazyWithReload(() => import('./components/OnboardingScreen'))
const YearSetupScreen       = lazyWithReload(() => import('./components/YearSetupScreen'))
const TutorOnboardingScreen = lazyWithReload(() => import('./components/TutorOnboardingScreen'))
const TutorSignupScreen     = lazyWithReload(() => import('./components/TutorSignupScreen'))
const GetAccessScreen       = lazyWithReload(() => import('./components/GetAccessScreen'))
const TermsScreen           = lazyWithReload(() => import('./components/TermsScreen'))
const PrivacyScreen         = lazyWithReload(() => import('./components/PrivacyScreen'))
const AdminScreen           = lazyWithReload(() => import('./components/AdminScreen'))
const TutorScreen           = lazyWithReload(() => import('./components/TutorScreen'))
const TutorPlanGate         = lazyWithReload(() => import('./components/TutorPlan'))
const WritingScreen         = lazyWithReload(() => import('./components/WritingScreen'))
const DiagnosticScreen      = lazyWithReload(() => import('./components/DiagnosticScreen'))
const BookCallScreen        = lazyWithReload(() => import('./components/BookCallScreen'))
const QuestionnaireScreen    = lazyWithReload(() => import('./components/QuestionnaireScreen'))
const GuestCallScreen       = lazyWithReload(() => import('./components/GuestCallScreen'))
const InviteScreen          = lazyWithReload(() => import('./components/InviteScreen'))
const PricingPage           = lazyWithReload(() => import('./components/PricingPage'))
const QuestionLabScreen     = lazyWithReload(() => import('./components/QuestionLabScreen'))
const ExamModeScreen        = lazyWithReload(() => import('./components/ExamModeScreen'))
const ExamBuilderScreen     = lazyWithReload(() => import('./components/ExamBuilderScreen'))
const ExamsScreen           = lazyWithReload(() => import('./components/ExamsScreen'))
const EssayMarkerScreen     = lazyWithReload(() => import('./components/EssayMarkerScreen'))
const SessionRoom           = lazyWithReload(() => import('./components/SessionRoom'))
const RecurringRoomPage     = lazyWithReload(() => import('./components/RecurringRoomPage'))
const ResetPasswordScreen   = lazyWithReload(() => import('./components/ResetPasswordScreen'))

// The signed-in study screens are split out too, so the landing and sign-in
// pages don't download the quiz engine, KaTeX and every progress screen.
// prefetchStudyScreens() warms them once someone signs in.
const SubjectPicker     = lazyWithReload(() => import('./components/SubjectPicker'))
const HomeScreen        = lazyWithReload(() => import('./components/HomeScreen'))
const QuizScreen        = lazyWithReload(() => import('./components/QuizScreen'))
const TitanDock         = lazyWithReload(() => import('./components/TitanDock'))
const LearnScreen       = lazyWithReload(() => import('./components/LearnScreen'))
const LeaderboardScreen = lazyWithReload(() => import('./components/LeaderboardScreen'))
const ProfileScreen     = lazyWithReload(() => import('./components/ProfileScreen'))
const AccountScreen     = lazyWithReload(() => import('./components/AccountScreen'))
const HistoryScreen     = lazyWithReload(() => import('./components/HistoryScreen'))

let studyScreensPrefetched = false
function prefetchStudyScreens() {
  if (studyScreensPrefetched) return
  studyScreensPrefetched = true
  // Most-used first.
  const run = () => [HomeScreen, QuizScreen, SubjectPicker, LearnScreen, ProfileScreen,
    HistoryScreen, LeaderboardScreen, AccountScreen].forEach(s => s.preload())
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 3000 })
  else setTimeout(run, 1500)
}

const GOLD   = 'var(--t-accent)'
const FONT_D = "'Sifonn Pro', sans-serif"
const FONT_B = "'Plus Jakarta Sans', sans-serif"

// Student navigation: three sections in the sidebar, each with tabs across the
// top of the page (SectionTabs) for its sub-pages. Pages with a `feature` only
// appear for subjects that switch it on (Admin → Curricula → Features); Essay
// Marker and the Exam builder are full-screen, so their entries open those
// screens. Exam mode is a switch in the Practice session builder rather than a
// page of its own.
// Sections marked `tutoring` only show for students with a tutor or a lesson.
// The Student Portal (`separate`) sits apart from the rest, above Change Subject.
const NAV_SECTIONS = [
  { icon: 'home', label: 'Practice', id: 'practice', pages: [
    { id: 'home',  label: 'Question Bank', path: '/question-bank' },
  ]},
  { icon: 'exam', label: 'Exams', id: 'exams', feature: 'test_maker', pages: [
    { id: 'exams', label: 'Exams', path: '/exams', feature: 'test_maker' },
  ]},
  { icon: 'learn', label: 'Learn', id: 'learn', pages: [
    { id: 'learn', label: 'Titan AI',      path: '/learn' },
    { id: 'essay', label: 'Essay Marker',  path: '/essay-lab', feature: 'essay_marker' },
  ]},
  { icon: 'portal', label: 'Student Portal', id: 'portal', tutoring: true, separate: true, pages: [
    { id: 'portal',     label: 'Overview',        path: '/portal' },
    { id: 'messages',   label: 'Messages',        path: '/portal/messages' },
    { id: 'lessons',    label: 'Lessons',         path: '/lessons' },
    { id: 'my-tutor',   label: 'Tutor and class', path: '/portal/tutor' },
  ]},
  { icon: 'pen', label: 'Writing', id: 'writing', feature: 'writing', pages: [
    { id: 'w-essay',   label: 'Write an Essay', path: '/writing/essay' },
    { id: 'w-planner', label: 'Prompt Planner', path: '/writing/planner' },
    { id: 'w-history', label: 'Writing History', path: '/writing/history' },
    { id: 'w-study',   label: 'Writing Plan',   path: '/writing/study-plan' },
  ]},
  { icon: 'profile', label: 'Progress', id: 'progress', pages: [
    { id: 'profile',     label: 'Overview',    path: '/my-progress' },
    { id: 'stats',       label: 'Your Statistics', path: '/my-stats' },
    { id: 'history',     label: 'History',     path: '/history' },
    { id: 'leaderboard', label: 'Leaderboard', path: '/leaderboard' },
  ]},
]
const NAV_ITEMS = NAV_SECTIONS.filter(sec => !sec.separate).map(sec => ({ icon: sec.icon, label: sec.label, id: sec.id, path: sec.pages[0].path, feature: sec.feature, tutoring: sec.tutoring }))
const LESSON_PATHS = ['/lessons', '/recordings', '/class-resources']

/** Whether this student has a tutor or a lesson (unlocks the Student Portal). */
function useHasTutoring(userId) {
  const [has, setHas] = useState(false)
  useEffect(() => {
    let cancelled = false
    hasTutoringAccess(userId).then(v => { if (!cancelled) setHas(v) })
    return () => { cancelled = true }
  }, [userId])
  return has
}

/** Unread tutor messages, refreshed every minute and whenever a conversation changes. */
function useUnreadMessages(enabled) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!enabled) return undefined
    let cancelled = false
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      fetchUnreadMessageCount().then(n => { if (!cancelled) setCount(n) }).catch(() => {})
    }
    refresh()
    const id = setInterval(refresh, 60_000)
    window.addEventListener('gf-messages-changed', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => { cancelled = true; clearInterval(id); window.removeEventListener('gf-messages-changed', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [enabled])
  return count
}

/** A section's pages that the current subject has switched on. */
function visiblePages(section, subject) {
  return section.pages.filter(page => !page.feature || subjectHasFeature(subject, page.feature))
}

// Older addresses that now open inside another tab.
const PATH_ALIASES = { '/': '/question-bank', '/quiz': '/question-bank', '/portal/class': '/portal/tutor', '/recordings': '/lessons', '/class-resources': '/lessons' }
// The exam builder and an exam's marking and result pages sit under Exams.
const tabPath = (pathname) => PATH_ALIASES[pathname] || (pathname === '/exam-builder' || pathname.startsWith('/exams/') ? '/exams' : pathname)

/** The Exams screens, with the attempt from the URL. */
function ExamsRoute({ view, theme, subject, profile, navigate }) {
  const { attemptId = null } = useParams()
  return (
    <ExamsScreen theme={theme} subject={subject} profile={profile} view={view} attemptId={attemptId}
      go={(path) => navigate(path)} newExam={(query) => navigate(`/exam-builder${query ? `?${query}` : ''}`)}
      onExit={() => navigate('/question-bank')} />
  )
}

function sectionForPath(pathname) {
  const p = tabPath(pathname)
  return NAV_SECTIONS.find(sec => sec.pages.some(page => page.path === p)) || null
}

// Cohesive lucide-style icon family — uniform 18px viewBox, 1.5 stroke, rounded caps/joins.
function NavIcon({ name, size = 18, color = 'currentColor' }) {
  const S = { fill: 'none', stroke: color, strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" style={{ flexShrink: 0, display: 'block' }} aria-hidden="true">
      {name === 'home'        && <><path d="M2.5 8.25 9 3l6.5 5.25V15a1 1 0 0 1-1 1h-3v-4.25h-3V16h-3a1 1 0 0 1-1-1Z" {...S} /></>}
      {name === 'learn'       && <><path d="M3 3.75A1.25 1.25 0 0 1 4.25 2.5H8v12.75H4.25A1.25 1.25 0 0 1 3 14V3.75Z" {...S} /><path d="M10 2.5h3.75A1.25 1.25 0 0 1 15 3.75V14a1.25 1.25 0 0 1-1.25 1.25H10V2.5Z" {...S} /></>}
      {name === 'profile'     && <><path d="M2.5 13.5 6.5 9l3 2.5L15.5 4.5" {...S} /><path d="M11.5 4.5h4v4" {...S} /></>}
      {name === 'leaderboard' && <><rect x="2.5" y="10" width="3.5" height="5.5" rx="0.75" {...S} /><rect x="7.25" y="6" width="3.5" height="9.5" rx="0.75" {...S} /><rect x="12" y="2" width="3.5" height="13.5" rx="0.75" {...S} /></>}
      {name === 'study'       && <><path d="M3 4h7" {...S} /><path d="M3 9h7" {...S} /><path d="M3 14h4.5" {...S} /><path d="M11 12.5 13 14.5 16 11" {...S} /></>}
      {name === 'history'     && <><circle cx="9" cy="9" r="6.5" {...S} /><path d="M9 5.25V9l2.75 1.5" {...S} /></>}
      {name === 'tutor'       && <><circle cx="9" cy="6.25" r="3" {...S} /><path d="M3.25 15.5a5.75 5.75 0 0 1 11.5 0" {...S} /></>}
      {name === 'admin'       && <><path d="M9 2 3.5 4v4.25c0 3.4 2.4 6.4 5.5 7.25 3.1-.85 5.5-3.85 5.5-7.25V4Z" {...S} /><path d="m6.75 9 1.75 1.75L11.5 7.5" {...S} /></>}
      {name === 'pen'         && <><path d="M12 3.5 6.5 9l-1 3.5 3.5-1L17.5 7 15 4.5l-3-1.5Z" {...S} /><path d="M3 15.5h5l1-1" {...S} /></>}
      {name === 'video'       && <><rect x="2" y="4.5" width="10" height="9" rx="1.5" {...S} /><path d="m12 8 4-2.25v6.5L12 10" {...S} /></>}
      {name === 'portal'      && <><path d="M1.75 6.5 9 3l7.25 3.5L9 10Z" {...S} /><path d="M4.5 8v3.75c0 1.1 2 2.25 4.5 2.25s4.5-1.15 4.5-2.25V8" {...S} /><path d="M16.25 6.5v4" {...S} /></>}
      {name === 'exam'        && <><path d="M4.5 2h6.5l3 3v10.25a.75.75 0 0 1-.75.75h-8.75a.75.75 0 0 1-.75-.75V2.75A.75.75 0 0 1 4.5 2Z" {...S} /><path d="M11 2v3h3" {...S} /><path d="M6.5 8.5h5" {...S} /><path d="M6.5 11h5" {...S} /><path d="M6.5 13.5h3" {...S} /></>}
      {name === 'list-check'  && <><path d="M3 5.5h2" {...S} /><path d="M3 9h2" {...S} /><path d="M3 12.5h2" {...S} /><path d="m8.5 9 2 2 3.5-3.5" {...S} /></>}
    </svg>
  )
}

// ── Sidebar ───────────────────────────────────────────────────────────────────
// The window colour: the sidebar sits on it and the page is an inset sheet on
// top (the page sheet itself is the theme's bg). One raised shade marks the
// active row and the menus; gold only on the logo, the active icon and badges.
// The colours come from the palette in use (lib/theme.js shellFor).
function shellColors(theme) {
  return shellFor(theme)
}

function UnreadBadge({ count }) {
  if (count <= 0) return null
  return (
    <span aria-label={`${count} unread message${count === 1 ? '' : 's'}`} style={{ minWidth: 18, height: 18, padding: '0 5px', borderRadius: 9, background: GOLD, color: 'var(--t-onAccent)', fontSize: 10.5, fontWeight: 800, lineHeight: '18px', textAlign: 'center', flexShrink: 0 }}>
      {count > 9 ? '9+' : count}
    </span>
  )
}

/** Close a popover on a click outside `ref` or on Escape. */
function useDismiss(open, ref, onDismiss) {
  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (!ref.current?.contains(e.target)) onDismiss() }
    const onKey = (e) => { if (e.key === 'Escape') onDismiss() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
}

// Live subjects for the sidebar's switcher; loaded once per page.
let subjectTilesCache = null

/** One sidebar link: the study pages, and the portals under Manage. */
function SidebarLink({ sb, icon, Icon, label, active, badge = 0, target, onClick }) {
  return (
    <button
      type="button"
      className="gf-nav-btn"
      data-active={active}
      data-tutorial-target={target}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 11, width: '100%', padding: '9px 12px', borderRadius: 8, border: 'none',
        background: active ? sb.raise : 'transparent', color: active ? sb.fg : sb.sub,
        boxShadow: active ? `0 0 0 1px ${sb.line}` : 'none',
        fontFamily: FONT_B, fontSize: 13.5, fontWeight: active ? 700 : 500, textAlign: 'left', cursor: 'pointer',
      }}
    >
      <span className="gf-nav-icon" style={{ display: 'flex', color: active ? sb.icon : 'inherit' }}>
        {Icon ? <Icon size={17} aria-hidden="true" /> : <NavIcon name={icon} size={17} color="currentColor" />}
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
      <UnreadBadge count={badge} />
    </button>
  )
}

function SidebarContent({ profile, subject, onChangeSubject, onSwitchSubject, subscriptions = [], fullAccess = false, onSignOut, theme, onToggleTheme, onClose }) {
  const navigate  = useNavigate()
  const location  = useLocation()
  const { level, pct } = getLevelProgress(profile.xp, rankAccuracy(profile))
  const rank = RANKS[level]
  const SB = shellColors(theme)
  const [accountOpen, setAccountOpen] = useState(false)
  const accountRef = useRef(null)
  const [subjectsOpen, setSubjectsOpen] = useState(false)
  const subjectsRef = useRef(null)
  const [subjectTiles, setSubjectTiles] = useState(subjectTilesCache)

  const go = (path) => { navigate(path); onClose?.() }

  useDismiss(accountOpen, accountRef, () => setAccountOpen(false))
  useDismiss(subjectsOpen, subjectsRef, () => setSubjectsOpen(false))

  // Studying, Tutor Portal or Admin, from the URL. Declared before the effects
  // below, which list it as a dependency (read during render).
  const workspace = workspaceForPath(location.pathname)

  // The student's subjects, fetched the first time the switcher opens.
  useEffect(() => {
    if (!subjectsOpen || subjectTilesCache || workspace !== 'study') return
    let cancelled = false
    fetchLiveCurricula()
      .then(cs => { subjectTilesCache = cs.map(curriculumToSubjectTile); if (!cancelled) setSubjectTiles(subjectTilesCache) })
      .catch(() => { if (!cancelled) setSubjectTiles([]) })
    return () => { cancelled = true }
  }, [subjectsOpen, workspace])
  const mySubjects = (subjectTiles || []).filter(s => s.available && subjectAccess(subscriptions, s, fullAccess) !== 'none').sort(compareSubjects)

  const switchTo = (tile) => {
    setSubjectsOpen(false)
    onSwitchSubject(tile)
    onClose?.()
  }

  // Single source of truth for nav items (incl. role-gated entries) so the active-state logic stays consistent.
  const hasTutoring = useHasTutoring(profile?.id)
  const isTutor = !!profile?.is_tutor
  const isAdmin = !!profile?.is_admin
  // Tutors see unread student messages on Messages, students on the Student Portal.
  const unreadMessages = useUnreadMessages(hasTutoring || isTutor)
  const portalActive = sectionForPath(location.pathname)?.id === 'portal'

  // Workspaces: Studying for everyone, plus Tutor Portal and Admin for those
  // roles. The sidebar shows the current workspace's sections; with more than
  // one, the top row switches between them.
  const workspaces = [
    { id: 'study', label: 'Studying', sub: formatSubjectLabel(subject || {}) || 'Practice, Learn and Progress', path: '/question-bank' },
    ...(isTutor ? [{ id: 'tutor', label: 'Tutor Portal', sub: 'Students, lessons and work', path: '/tutor' }] : []),
    ...(isAdmin ? [{ id: 'admin', label: 'Admin', sub: 'Manage gradefarm', path: '/admin' }] : []),
    // GAMSAT reviewers who aren't admins (admins review from Admin).
    ...(profile?.is_gamsat_reviewer && !isAdmin ? [{ id: 'review', label: 'Review', sub: 'GAMSAT questions', path: '/review' }] : []),
  ]
  const multiWorkspace = workspaces.length > 1
  const currentWorkspace = workspaces.find(w => w.id === workspace) || workspaces[0]
  const portalSection = sectionForPortalPath(location.pathname)
  const portalGroups = workspace === 'tutor' ? TUTOR_NAV : workspace === 'admin' ? ADMIN_NAV : null
  // Counts the portals report for their sections (overdue work, review queue…).
  const [portalBadges, setPortalBadges] = useState({})
  useEffect(() => {
    const onBadges = (e) => setPortalBadges(prev => ({ ...prev, [e.detail.workspace]: e.detail.badges }))
    window.addEventListener(PORTAL_BADGES_EVENT, onBadges)
    return () => window.removeEventListener(PORTAL_BADGES_EVENT, onBadges)
  }, [])
  const badgeFor = (id) => (workspace === 'tutor' && id === 'messages' ? unreadMessages : portalBadges[workspace]?.[id] || 0)

  // Study navigation; the portals' sections replace it in their workspaces.
  const navItems = NAV_ITEMS.filter(item => (!item.feature || subjectHasFeature(subject, item.feature)) && (!item.tutoring || hasTutoring))
  const isActivePath = (p) =>
    sectionForPath(location.pathname)?.pages[0].path === p ||
    location.pathname === p ||
    (p === '/home' && location.pathname === '/') ||
    (p === '/question-bank' && location.pathname === '/quiz') ||
    // Writing module uses /writing/* routes
    (p.startsWith('/writing/') && location.pathname === p)

  const menuItem = {
    display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '8px 10px', borderRadius: 7, border: 'none',
    background: 'transparent', color: SB.fg, fontFamily: FONT_B, fontSize: 13, fontWeight: 500, textAlign: 'left', cursor: 'pointer',
  }

  return (
    <div className="gf-sidebar" style={{
      display: 'flex', flexDirection: 'column', height: '100%', fontFamily: FONT_B, background: SB.bg,
      // The whole panel scrolls (short screens, phone drawer); the nav list grows
      // to keep the account row at the bottom when there's room.
      position: 'relative', overflowX: 'hidden', overflowY: 'auto', overscrollBehavior: 'contain', scrollbarWidth: 'thin',
    }}>
      <style>{`
        .gf-nav-btn:focus-visible, .gf-side-btn:focus-visible { outline: 2px solid ${GOLD}; outline-offset: -2px; }
        .gf-logo:focus-visible { outline: 2px solid ${GOLD}; outline-offset: 2px; }
        .gf-nav-btn[data-active="false"]:hover { background: ${SB.hover} !important; color: ${SB.fg} !important; }
        .gf-side-btn:hover { background: ${SB.hover} !important; }
      `}</style>

      {/* Logo: the brand's own colours (as in the app icon), in a navy box the
          same shape as the subject row below it */}
      <div style={{ padding: '14px 12px 10px', flexShrink: 0 }}>
        <button type="button" className="gf-logo" onClick={() => go('/home')} aria-label="gradefarm home"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: 48, borderRadius: 9, border: `1px solid ${theme === 'dark' ? SB.line : 'var(--t-text)'}`, background: theme === 'dark' ? SB.raise : 'var(--t-text)', cursor: 'pointer', fontFamily: FONT_D, fontSize: 19, letterSpacing: 1.5, lineHeight: 1 }}>
          <span style={{ color: theme === 'dark' ? 'var(--t-text)' : 'var(--t-bgCard)' }}>grade</span><span style={{ color: GOLD }}>farm.</span>
        </button>
      </div>

      {/* Subject: shows it and switches it in place */}
      <div ref={subjectsRef} style={{ padding: '0 12px', flexShrink: 0 }}>
        <button
          type="button"
          className="gf-side-btn"
          data-tutorial-target="subject-chip"
          onClick={() => (onSwitchSubject || multiWorkspace ? setSubjectsOpen(v => !v) : onChangeSubject())}
          aria-expanded={onSwitchSubject || multiWorkspace ? subjectsOpen : undefined}
          aria-controls={onSwitchSubject || multiWorkspace ? 'gf-subject-menu' : undefined}
          title={multiWorkspace ? 'Switch workspace or subject' : 'Switch subject'}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%', padding: '9px 10px', borderRadius: 9, border: `1px solid ${SB.line}`, background: SB.raise, cursor: 'pointer', fontFamily: FONT_B, textAlign: 'left' }}
        >
          <span style={{ minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 11, color: SB.dim, fontWeight: 500 }}>
              {!multiWorkspace ? 'Subject' : workspace === 'study' ? 'Studying' : 'Workspace'}
            </span>
            <span style={{ display: 'block', fontSize: 12.5, color: SB.fg, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {workspace === 'study' ? (formatSubjectLabel(subject || {}) || 'Choose a subject') : currentWorkspace.label}
            </span>
          </span>
          <ChevronsUpDown size={15} color={SB.dim} aria-hidden="true" style={{ flexShrink: 0 }} />
        </button>
        {subjectsOpen && (
          <div id="gf-subject-menu"
            style={{ marginTop: 6, padding: 6, borderRadius: 10, background: SB.raise, border: `1px solid ${SB.line}`, boxShadow: SB.menuShadow, display: 'flex', flexDirection: 'column', maxHeight: 420, overflowY: 'auto' }}>
            {multiWorkspace && (
              <>
                <div style={{ fontSize: 11, color: SB.dim, fontWeight: 600, padding: '4px 10px 2px' }}>Workspace</div>
                {workspaces.map(w => (
                  <button key={w.id} type="button" className="gf-side-btn" aria-current={w.id === workspace ? 'true' : undefined}
                    onClick={() => { setSubjectsOpen(false); if (w.id !== workspace) go(w.path) }}
                    style={{ ...menuItem, fontWeight: w.id === workspace ? 700 : 500 }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block' }}>{w.label}</span>
                      <span style={{ display: 'block', fontSize: 11.5, color: SB.dim, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.sub}</span>
                    </span>
                    {w.id === workspace && <Check size={15} color={GOLD} aria-hidden="true" style={{ flexShrink: 0 }} />}
                  </button>
                ))}
              </>
            )}
            {workspace === 'study' && onSwitchSubject && (<>
            {multiWorkspace && <div style={{ fontSize: 11, color: SB.dim, fontWeight: 600, padding: '10px 10px 2px', borderTop: `1px solid ${SB.line}`, marginTop: 4 }}>Subject</div>}
            <div role="listbox" aria-label="Your subjects" style={{ display: 'flex', flexDirection: 'column' }}>
            {subjectTiles === null
              ? <div style={{ padding: '8px 10px', fontSize: 12.5, color: SB.dim }}>Loading subjects…</div>
              : mySubjects.map(tile => {
                  const current = tile.id === subject?.id
                  return (
                    <button key={tile.id} type="button" role="option" aria-selected={current} className="gf-side-btn"
                      onClick={() => (current ? setSubjectsOpen(false) : switchTo(tile))}
                      style={{ ...menuItem, fontWeight: current ? 700 : 500 }}>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block' }}>{formatSubjectLabel(tile)}</span>
                        {tile.stage && <span style={{ display: 'block', fontSize: 11.5, color: SB.dim, fontWeight: 500 }}>{tile.stage}</span>}
                      </span>
                      {current && <Check size={15} color={GOLD} aria-hidden="true" style={{ flexShrink: 0 }} />}
                    </button>
                  )
                })}
            <button type="button" className="gf-side-btn" onClick={() => { setSubjectsOpen(false); onChangeSubject(); onClose?.() }}
              style={{ ...menuItem, color: SB.sub, fontSize: 12.5, borderTop: subjectTiles === null || mySubjects.length === 0 ? 'none' : `1px solid ${SB.line}`, borderRadius: 0, marginTop: 4, paddingTop: 10 }}>
              Browse all subjects
            </button>
            </div>
            </>)}
          </div>
        )}
      </div>

      {/* Study navigation */}
      <nav aria-label={workspace === 'study' ? 'Main' : currentWorkspace.label} style={{ flex: '1 0 auto', padding: '14px 12px 12px', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {portalGroups ? portalGroups.map((group, gi) => (
          <div key={gi} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {group.label && <div style={{ fontSize: 11.5, color: SB.dim, fontWeight: 600, padding: '0 12px', margin: '14px 0 4px' }}>{group.label}</div>}
            {group.items.map(item => (
              <SidebarLink sb={SB} key={item.id} Icon={item.icon} label={item.label} active={portalSection === item.id}
                target={workspace === 'tutor' && item.id === 'overview' ? 'nav-tutor' : `nav-${workspace}-${item.id}`}
                badge={badgeFor(item.id)} onClick={() => go(`/${workspace}/${item.id}`)} />
            ))}
          </div>
        )) : (
          <>
            {navItems.map(item => (
              <SidebarLink sb={SB} key={item.id} icon={item.icon} label={item.label} active={isActivePath(item.path)}
                target={`nav-${item.id}`} onClick={() => go(item.path)} />
            ))}
            {hasTutoring && (
              <>
                <div style={{ fontSize: 11.5, color: SB.dim, fontWeight: 600, padding: '0 12px', margin: '14px 0 4px' }}>Your tutor</div>
                <SidebarLink sb={SB} icon="portal" label="Student Portal" active={portalActive} target="nav-portal"
                  badge={isTutor ? 0 : unreadMessages} onClick={() => go('/portal')} />
              </>
            )}
          </>
        )}
      </nav>

      {/* Footer: family switcher (parents), then the account row and its menu */}
      <div ref={accountRef} style={{ padding: '8px 12px 12px', display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
        <FamilySwitcher profile={profile} sb={SB} />
        {accountOpen && (
          <div id="gf-account-menu" style={{ padding: 6, borderRadius: 10, background: SB.raise, border: `1px solid ${SB.line}`, boxShadow: SB.menuShadow, display: 'flex', flexDirection: 'column' }}>
            <button type="button" className="gf-side-btn" style={menuItem} onClick={() => { setAccountOpen(false); go('/my-account') }}>
              <UserRound size={16} color={SB.sub} aria-hidden="true" />My account
            </button>
            {isTutor && (
              <>
                <button type="button" className="gf-side-btn" style={menuItem} onClick={() => { setAccountOpen(false); go('/tutor/profile') }}>
                  <IdCard size={16} color={SB.sub} aria-hidden="true" />Tutor profile
                </button>
                <button type="button" className="gf-side-btn" style={menuItem} onClick={() => { setAccountOpen(false); go('/tutor/plan') }}>
                  <CreditCard size={16} color={SB.sub} aria-hidden="true" />Plan and billing
                </button>
              </>
            )}
            <button type="button" className="gf-side-btn" role="switch" aria-checked={theme === 'dark'} style={menuItem} onClick={onToggleTheme}>
              <Moon size={16} color={SB.sub} aria-hidden="true" />
              <span style={{ flex: 1 }}>Dark mode</span>
              <span aria-hidden="true" style={{ width: 28, height: 16, borderRadius: 999, background: theme === 'dark' ? SB.fg : SB.dim, position: 'relative', flexShrink: 0 }}>
                <span style={{ position: 'absolute', top: 2, left: theme === 'dark' ? 14 : 2, width: 12, height: 12, borderRadius: '50%', background: theme === 'dark' ? SB.bg : SB.raise, transition: 'left 0.15s' }} />
              </span>
            </button>
            <button type="button" className="gf-side-btn" style={menuItem} onClick={onSignOut}>
              <LogOut size={16} color={SB.sub} aria-hidden="true" />Sign out
            </button>
          </div>
        )}
        <button
          type="button"
          className="gf-side-btn"
          aria-expanded={accountOpen}
          aria-controls="gf-account-menu"
          onClick={() => setAccountOpen(v => !v)}
          style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: 10, borderRadius: 9, border: 'none', background: accountOpen ? SB.raise : 'transparent', cursor: 'pointer', fontFamily: FONT_B, textAlign: 'left' }}
        >
          <span style={{ width: 30, height: 30, borderRadius: '50%', background: GOLD, color: 'var(--t-onAccent)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800, flexShrink: 0 }}>
            {profile.display_name[0].toUpperCase()}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: SB.fg, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{profile.display_name}</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: SB.dim }}>
              <RankIcon level={level} size={11} />{rank} · {profile.xp.toLocaleString()} XP
            </span>
            <span title={`Level ${level}`} style={{ display: 'block', height: 3, borderRadius: 2, background: SB.line, overflow: 'hidden', marginTop: 5 }}>
              <span style={{ display: 'block', width: `${pct}%`, height: '100%', background: GOLD }} />
            </span>
          </span>
          <Ellipsis size={16} color={SB.dim} aria-hidden="true" style={{ flexShrink: 0 }} />
        </button>
      </div>
    </div>
  )
}


// ── Locked Subject Screen ─────────────────────────────────────────────────────
function LockedSubjectScreen({ subject, reason = 'locked', onChangeSubject, theme, onUpgrade = null }) {
  const t = THEMES[theme]
  const navigate = useNavigate()
  const exam = reason === 'exam' || reason === 'test'
  const feature = reason === 'test' ? 'The exam builder' : 'Exam Mode'
  return (
    <div style={{ minHeight: '100vh', background: t.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16, padding: 24, fontFamily: "'Plus Jakarta Sans', sans-serif", textAlign: 'center' }}>
      <Lock size={48} color={GOLD} aria-hidden="true" />
      <h2 style={{ fontSize: 22, fontWeight: 800, color: t.text, margin: 0 }}>{exam ? `${feature} is for paid subjects` : `Unlock ${formatSubjectLabel(subject)}`}</h2>
      <p style={{ fontSize: 14, color: t.textMuted, maxWidth: 380, lineHeight: 1.6, margin: 0 }}>
        {exam
          ? reason === 'test'
            ? <>Printable practice exams aren't part of the free subject. Subscribe to <strong style={{ color: t.text }}>{formatSubjectLabel(subject)}</strong> to make them. You can cancel any time.</>
            : <>Full practice exams aren't part of the free subject. Subscribe to <strong style={{ color: t.text }}>{formatSubjectLabel(subject)}</strong> to sit them. You can cancel any time.</>
          : <>You don't have access to <strong style={{ color: t.text }}>{formatSubjectLabel(subject)}</strong> yet. Try it as your free subject or subscribe. You can cancel any time.</>}
      </p>
      <button onClick={onUpgrade || (() => navigate('/get-access', { state: { subject } }))} style={{ padding: '12px 24px', borderRadius: 12, border: 'none', background: GOLD, color: 'var(--t-onAccent)', fontSize: 14, fontWeight: 800, cursor: 'pointer', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
        {onUpgrade ? 'Unlock it →' : 'See plans →'}
      </button>
      <button onClick={onChangeSubject} style={{ padding: '10px 20px', borderRadius: 10, border: `1px solid ${t.border}`, background: 'transparent', color: t.textMuted, fontSize: 13, cursor: 'pointer', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
        {exam ? '← Back to practice' : '← Back to subject picker'}
      </button>
    </div>
  )
}

/** A tutor-included subject whose diagnostic the student hasn't done yet: it comes first. */
function DiagnosticDueScreen({ subject, diagnostic, onChangeSubject, theme }) {
  const t = THEMES[theme]
  const navigate = useNavigate()
  const FONT = "'Plus Jakarta Sans', sans-serif"
  return (
    <div style={{ minHeight: '100vh', background: t.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16, padding: 24, fontFamily: FONT, textAlign: 'center' }}>
      <ClipboardList size={48} color={GOLD} aria-hidden="true" />
      <h2 style={{ fontSize: 22, fontWeight: 800, color: t.text, margin: 0 }}>First, a quick check-in</h2>
      <p style={{ fontSize: 14, color: t.textMuted, maxWidth: 420, lineHeight: 1.6, margin: 0 }}>
        Your tutor wants to see where you're at in <strong style={{ color: t.text }}>{formatSubjectLabel(subject)}</strong> before you start practising.
        It's 20 questions with no time limit. Your results go to your tutor and set up your practice.
      </p>
      <button onClick={() => navigate(`/diagnostic/${encodeURIComponent(diagnostic.token)}`)} style={{ padding: '12px 24px', borderRadius: 12, border: 'none', background: GOLD, color: 'var(--t-onAccent)', fontSize: 14, fontWeight: 800, cursor: 'pointer', fontFamily: FONT }}>
        Start the diagnostic →
      </button>
      <button onClick={onChangeSubject} style={{ padding: '10px 20px', borderRadius: 10, border: `1px solid ${t.border}`, background: 'transparent', color: t.textMuted, fontSize: 13, cursor: 'pointer', fontFamily: FONT }}>
        ← Back to subject picker
      </button>
    </div>
  )
}

/** Year level (7–12) a subject's stage points to: "Year 11" → 11, SACE "Stage 1"/"Stage 2" → 11/12. */

// ── AppShell ──────────────────────────────────────────────────────────────────
/** Links to the sub-pages of the current sidebar section (e.g. Progress → Overview · Your Statistics · …), with a gold bar that slides to the current one. */
function SectionTabs({ theme, subject, phone = false }) {
  const t = THEMES[theme]
  const navigate = useNavigate()
  const location = useLocation()
  const stripRef = useRef(null)
  const activeRef = useRef(null)
  const section = sectionForPath(location.pathname)
  // On a phone, pages with their own tile on Home don't repeat here.
  const pages = section ? visiblePages(section, subject).filter(p => !(phone && PHONE_OWN_TILE.has(p.id))) : []
  const current = tabPath(location.pathname)
  const unread = useUnreadMessages(section?.id === 'portal')
  // The gold bar under the current page: measured from its link, it slides
  // between pages (only after its first placement, so it doesn't fly in).
  const [bar, setBar] = useState(null)
  const [animate, setAnimate] = useState(false)
  // Which edges have more tabs past them (narrow screens): those edges fade.
  const [more, setMore] = useState({ left: false, right: false })

  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip) return undefined
    const measure = () => {
      const el = activeRef.current
      setBar(el ? { x: el.offsetLeft, w: el.offsetWidth } : null)
      setMore({ left: strip.scrollLeft > 2, right: strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2 })
    }
    measure()
    // Keep the current tab in view when the strip scrolls sideways.
    const el = activeRef.current
    if (el && strip.scrollWidth > strip.clientWidth) {
      const left = el.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2
      strip.scrollTo({ left: Math.max(0, left), behavior: animate ? 'smooth' : 'auto' })
    }
    const id = requestAnimationFrame(() => setAnimate(true))
    strip.addEventListener('scroll', measure, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(strip)
    return () => { cancelAnimationFrame(id); strip.removeEventListener('scroll', measure); ro?.disconnect() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, pages.length])

  if (pages.length < 2) return null
  const fade = (on) => (on ? 'transparent, #000 28px' : '#000, #000')
  const mask = `linear-gradient(to right, ${fade(more.left)}, ${more.right ? '#000 calc(100% - 28px), transparent' : '#000, #000'})`
  return (
    // Page links (not tabs): each is its own address. The bottom rule is an
    // inset shadow painted under the links rather than a border, which gave
    // the strip a scrollbar on Windows.
    <nav aria-label={section.label} data-tutorial-target={`tabs-${section.id}`} className="gf-tabs-nav"
      style={{ flexShrink: 0, boxShadow: `inset 0 -1px 0 ${t.border}`, fontFamily: FONT_B, background: 'var(--t-bg)' }}>
      <style>{`
        .gf-tab { position: relative; display: inline-flex; align-items: center; gap: 7px; height: 44px; padding: 0 14px; margin-bottom: 0;
          border-radius: 8px 8px 0 0; color: var(--t-textMuted); font-size: 14px; font-weight: 700; text-decoration: none; white-space: nowrap;
          transition: color 0.2s ease, background-color 0.2s ease; }
        .gf-tab:hover { color: var(--t-text); background: color-mix(in srgb, var(--t-text) 5%, transparent); }
        .gf-tab[aria-current="page"], .gf-tab[aria-current="page"]:hover { color: var(--t-text); background: transparent; cursor: default; }
        .gf-tab:focus-visible { outline: 2px solid var(--t-accent); outline-offset: -2px; }
        .gf-tab-bar { position: absolute; left: 0; bottom: 0; height: 3px; border-radius: 3px 3px 0 0; background: var(--t-accent); pointer-events: none; }
        .gf-tab-bar.slide { transition: transform 0.3s cubic-bezier(.3,.7,.2,1), width 0.3s cubic-bezier(.3,.7,.2,1); }
        .gf-tab-badge { min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box; border-radius: 999px; display: inline-grid; place-items: center;
          background: var(--t-accent); color: var(--t-onAccent); font-size: 11px; font-weight: 800; font-variant-numeric: tabular-nums; }
        .gf-section-tabs { padding: 6px 32px 0; }
        @media (max-width: 859px) { .gf-section-tabs { padding: 0 10px; } .gf-tab { padding: 0 12px; height: 42px; } .gf-tabs-nav { position: sticky; top: 52px; z-index: 90; } }
        @media (prefers-reduced-motion: reduce) { .gf-tab, .gf-tab-bar.slide { transition: none; } }
      `}</style>
      <div ref={stripRef} className="gf-section-tabs"
        style={{ position: 'relative', display: 'flex', gap: 2, overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none', WebkitMaskImage: mask, maskImage: mask }}>
        {pages.map(page => {
          const active = page.path === current
          const badge = page.id === 'messages' && unread > 0 ? unread : 0
          return (
            <a key={page.id} href={page.path} ref={active ? activeRef : undefined} className="gf-tab"
              aria-current={active ? 'page' : undefined}
              onClick={(e) => {
                // A modified click opens a new tab as usual; a plain one stays in the app.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
                e.preventDefault()
                if (!active) navigate(page.path)
              }}>
              {page.label}
              {badge > 0 && <span className="gf-tab-badge">{badge > 99 ? '99+' : badge}<span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}> unread</span></span>}
            </a>
          )
        })}
        {bar && <span aria-hidden="true" className={`gf-tab-bar${animate ? ' slide' : ''}`} style={{ width: bar.w, transform: `translateX(${bar.x}px)` }} />}
      </div>
    </nav>
  )
}

// ── Phones: Home ──────────────────────────────────────────────────────────────
// Phones have no tab bar. Home (/start) is the menu: one tile per feature, and
// each feature opens full screen with a back button to here (PhoneBar).

/** Where a student lands: Home on a phone, the Question Bank elsewhere. */
function studentStartPath() {
  return typeof window !== 'undefined' && window.innerWidth < 860 ? '/start' : '/question-bank'
}

// The title in a phone feature screen's bar, by address.
const PHONE_TITLES = [
  ['/question-bank', 'Question Bank'],
  ['/learn', 'Learn'],
  ['/essay-lab', 'Essay Marker'],
  ['/exams', 'Exams'],
  ['/my-progress', 'Progress'],
  ['/my-stats', 'Progress'],
  ['/history', 'History'],
  ['/leaderboard', 'League'],
  ['/my-account', 'Your account'],
  ['/portal', 'Your tutor'],
  ['/lessons', 'Your tutor'],
  ['/recordings', 'Your tutor'],
  ['/class-resources', 'Your tutor'],
  ['/writing', 'Writing'],
]
function phoneTitleFor(pathname) {
  const hit = PHONE_TITLES.find(([p]) => pathname === p || pathname.startsWith(`${p}/`))
  return hit ? hit[1] : (sectionForPath(pathname)?.label || '')
}

// Pages with their own tile on phone Home don't repeat as section tabs there.
const PHONE_OWN_TILE = new Set(['history', 'leaderboard', 'essay'])

/** Phones: the bar at the top. Home shows the wordmark; every other page a back button and its title. */
function PhoneBar({ theme, home }) {
  const t = THEMES[theme]
  const navigate = useNavigate()
  const location = useLocation()
  if (home) return (
    <div style={{ position: 'sticky', top: 0, zIndex: 100, height: 52, boxSizing: 'border-box', background: t.bg, borderBottom: `1px solid ${t.border}`, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
      <span style={{ fontFamily: FONT_D, fontSize: 17, letterSpacing: 1 }}>
        <span style={{ color: t.text }}>grade</span><span style={{ color: GOLD }}>farm.</span>
      </span>
    </div>
  )
  return (
    <div style={{ position: 'sticky', top: 0, zIndex: 100, height: 64, boxSizing: 'border-box', background: t.bg, borderBottom: `1px solid ${t.border}`, padding: '0 14px', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, fontFamily: FONT_B }}>
      <button type="button" onClick={() => navigate('/start')} aria-label="Back to Home" className="gf-phone-back"
        style={{ width: 44, height: 44, flexShrink: 0, borderRadius: '50%', border: `1px solid ${t.border}`, background: t.bgCard, color: t.text, display: 'grid', placeItems: 'center', cursor: 'pointer' }}>
        <ChevronLeft size={20} strokeWidth={2.2} aria-hidden="true" />
      </button>
      <h1 style={{ margin: 0, flex: 1, minWidth: 0, fontSize: 20, lineHeight: '26px', fontWeight: 800, letterSpacing: '-0.02em', color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {phoneTitleFor(location.pathname)}
      </h1>
    </div>
  )
}

/** Phones: Home, a menu of every feature this student has. */
function PhoneHome({ theme, profile, subject, onChangeSubject }) {
  const t = THEMES[theme]
  const navigate = useNavigate()
  const hasTutoring = useHasTutoring(profile?.id)
  const unread = useUnreadMessages(hasTutoring)
  const first = (profile?.display_name || '').trim().split(/\s+/)[0]

  const icon = (Icon) => <Icon size={26} strokeWidth={1.7} aria-hidden="true" />
  const study = [
    { id: 'qb', label: 'Question Bank', icon: icon(SquareCheck), path: '/question-bank' },
    { id: 'titan', label: 'Ask Titan', icon: icon(MessageSquareText), path: '/learn', learn: 'ask' },
    { id: 'lessons', label: 'Lessons', icon: <NavIcon name="learn" size={26} />, path: '/learn', learn: 'lesson' },
    subjectHasFeature(subject, 'test_maker') && { id: 'exams', label: 'Exams', icon: <NavIcon name="exam" size={26} />, path: '/exams' },
    subjectHasFeature(subject, 'essay_marker') && { id: 'essay', label: 'Essay Marker', icon: <NavIcon name="pen" size={26} />, path: '/essay-lab' },
    isGamsatSubject(subject) && { id: 'mocks', label: 'GAMSAT mocks', icon: <NavIcon name="exam" size={26} />, path: '/mocks' },
    writingSubjectFor(subject) && { id: 'writing', label: 'Writing', icon: icon(NotebookPen), path: '/writing/essay' },
    hasTutoring && { id: 'tutor', label: 'Your tutor', icon: <NavIcon name="video" size={26} />, path: '/portal', badge: unread },
  ].filter(Boolean)
  const activity = [
    { id: 'progress', label: 'Progress', icon: <NavIcon name="profile" size={20} />, path: '/my-progress' },
    { id: 'history', label: 'History', icon: <NavIcon name="history" size={20} />, path: '/history' },
    { id: 'league', label: 'League', icon: <NavIcon name="leaderboard" size={20} />, path: '/leaderboard' },
  ]
  const open = (item) => navigate(item.path, item.learn ? { state: { learnMode: item.learn } } : undefined)
  const heading = { fontSize: 12, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: t.textMuted }

  return (
    <div style={{ padding: '16px 14px 28px', display: 'flex', flexDirection: 'column', gap: 16, fontFamily: FONT_B, color: t.text }}>
      <style>{`
        .gf-home-tile { transition: background-color 0.15s ease, transform 0.1s ease; -webkit-tap-highlight-color: transparent; }
        .gf-home-tile:active { transform: scale(0.98); background: var(--t-bgHover); }
        .gf-home-tile:focus-visible { outline: 2px solid var(--t-accent); outline-offset: 2px; }
        @media (prefers-reduced-motion: reduce) { .gf-home-tile { transition: none; } .gf-home-tile:active { transform: none; } }
      `}</style>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <h1 style={{ margin: 0, fontSize: 24, lineHeight: '32px', fontWeight: 800, letterSpacing: '-0.02em', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {first ? `Hi ${first}` : 'Hi'}
        </h1>
        <button type="button" onClick={onChangeSubject} aria-label={`Studying ${formatSubjectLabel(subject || {})}. Change subject`} className="gf-home-tile"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 40, maxWidth: '62%', padding: '0 12px', borderRadius: 999, border: `1px solid ${t.border}`, background: t.bgCard, color: t.text, fontFamily: FONT_B, fontSize: 13.5, fontWeight: 800, cursor: 'pointer' }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{formatSubjectLabel(subject || {})}</span>
          <ChevronDown size={14} strokeWidth={2.4} color={t.textMuted} aria-hidden="true" style={{ flexShrink: 0 }} />
        </button>
      </div>

      <section aria-label="Study" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={heading}>Study</span>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
          {study.map(item => (
            <button key={item.id} type="button" onClick={() => open(item)} className="gf-home-tile" data-tutorial-target={`home-${item.id}`}
              style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'space-between', height: 104, boxSizing: 'border-box', padding: 14, borderRadius: 16, border: `1px solid ${t.border}`, background: t.bgCard, color: t.text, fontFamily: FONT_B, textAlign: 'left', cursor: 'pointer' }}>
              {item.icon}
              <span style={{ fontSize: 15.5, fontWeight: 800 }}>{item.label}</span>
              {item.badge > 0 && (
                <span aria-label={`${item.badge} unread`} style={{ position: 'absolute', top: 12, right: 12, minWidth: 20, height: 20, padding: '0 6px', boxSizing: 'border-box', borderRadius: 999, background: t.danger, color: '#fff', fontSize: 11, fontWeight: 800, display: 'grid', placeItems: 'center' }}>
                  {item.badge > 9 ? '9+' : item.badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </section>

      <section aria-label="My activity" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={heading}>My activity</span>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
          {activity.map(item => (
            <button key={item.id} type="button" onClick={() => open(item)} className="gf-home-tile"
              style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, height: 68, boxSizing: 'border-box', padding: '0 8px', borderRadius: 14, border: `1px solid ${t.border}`, background: t.bgCard, color: t.text, fontFamily: FONT_B, fontSize: 13, fontWeight: 800, cursor: 'pointer', minWidth: 0 }}>
              {item.icon}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Account" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={heading}>Account</span>
        <button type="button" onClick={() => navigate('/my-account')} className="gf-home-tile"
          style={{ display: 'flex', alignItems: 'center', gap: 10, height: 56, boxSizing: 'border-box', padding: '0 14px', borderRadius: 14, border: `1px solid ${t.border}`, background: t.bgCard, color: t.text, fontFamily: FONT_B, fontSize: 14.5, fontWeight: 800, cursor: 'pointer', textAlign: 'left' }}>
          <UserRound size={20} strokeWidth={1.8} aria-hidden="true" />
          <span style={{ flex: 1 }}>Your account</span>
          <ChevronRight size={18} color={t.textFaint} aria-hidden="true" />
        </button>
      </section>
    </div>
  )
}

/** Banner across student pages while one of their lessons can be joined. */
function LiveLessonBanner({ profile, theme }) {
  const t = THEMES[theme]
  const navigate = useNavigate()
  const location = useLocation()
  const hasTutoring = useHasTutoring(profile?.id)
  const [sessions, setSessions] = useState([])
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!hasTutoring) return undefined
    let cancelled = false
    const poll = () => {
      setNow(Date.now())
      fetchTutoringSessions({ from: Date.now() - 6 * 3600_000, to: Date.now() + 3600_000, limit: 20 })
        .then(rows => { if (!cancelled) setSessions(rows || []) })
        .catch(() => {})
    }
    poll()
    const id = setInterval(poll, 60_000)
    return () => { cancelled = true; clearInterval(id) }
  }, [hasTutoring])

  const lesson = sessions.find(s => isJoinable(s, now))
  if (!lesson || location.pathname === '/lessons') return null
  const started = lesson.status === 'active' || now >= new Date(lesson.scheduled_at).getTime()
  return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 20px', flexShrink: 0, fontFamily: FONT_B, borderBottom: `1px solid ${t.border}`, background: 'color-mix(in srgb, var(--t-accent) 10%, transparent)' }}>
      <Radio size={17} color={t.goldText} aria-hidden="true" style={{ flexShrink: 0 }} />
      <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        <strong>{lesson.title || 'Your lesson'}</strong>
        <span style={{ color: t.textMuted }}> {started ? 'is happening now' : 'is about to start'} · with {lesson.other_party_name || 'your tutor'}</span>
      </div>
      <button type="button" onClick={() => navigate(`/session/${lesson.id}`)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 7, height: 34, padding: '0 14px', borderRadius: 9, border: 'none', background: GOLD, color: 'var(--t-onAccent)', fontFamily: FONT_B, fontSize: 13, fontWeight: 800, cursor: 'pointer', flexShrink: 0 }}>
        <Video size={15} aria-hidden="true" /> Join
      </button>
    </div>
  )
}

// focus: a practice or exam session. On a phone it fills the screen exactly,
// with no app bar (End leaves it), so the question can sit in the middle and
// its buttons along the bottom; the screen inside scrolls on its own.
function AppShell({ children, profile, subject, onChangeSubject, onSwitchSubject, subscriptions, fullAccess, onSignOut, theme, onToggleTheme, onProfileUpdated, focus = false }) {
  const t = THEMES[theme]
  const [menuOpen, setMenuOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(window.innerWidth < 860)
  const fit = focus && isMobile
  const navigate = useNavigate()
  const location = useLocation()
  // Phones, studying: no tab bar. Home (/start) is the menu, and every other
  // page has a bar with a back button to it (PhoneBar).
  const studyPhone = isMobile && !fit && workspaceForPath(location.pathname) === 'study'

  // Page tips: the first time someone opens a page, show that page's tips
  // (lib/pageTips). Pages can also ask for theirs at a moment that suits them
  // (the question screen at the first wrong answer) with a gf-page-tip event.
  const [tips, setTips] = useState(null) // { page, steps }
  const tipsRef = useRef(null)
  tipsRef.current = tips
  const showTipsFor = useCallback((page) => {
    if (!page || !profile?.id || !profile.onboarding_completed || tipsRef.current) return false
    if (seenTips(profile)[page]) return false
    const mobile = window.innerWidth < 860
    // Only what's on screen now: a hidden screen's elements don't count.
    const steps = (PAGE_TIPS[page]?.steps || []).filter(st => {
      if (st.sidebar && mobile) return false
      const el = document.querySelector(`[data-tutorial-target="${st.target}"]`)
      return !!el && el.getClientRects().length > 0
    })
    if (!steps.length) return false
    setTips({ page, steps })
    markTipsSeen(profile, page).then(next => onProfileUpdated?.({ tours_seen: next }))
    return true
  }, [profile, onProfileUpdated])
  useEffect(() => {
    setTips(null)
    const page = tipPageFor(location.pathname)
    if (!page) return
    // Give the page a moment to load what the tips point at.
    const timer = setTimeout(() => showTipsFor(page), 900)
    return () => clearTimeout(timer)
  }, [location.pathname]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onTip = (e) => { setTimeout(() => showTipsFor(e.detail?.page), 250) }
    window.addEventListener('gf-page-tip', onTip)
    return () => window.removeEventListener('gf-page-tip', onTip)
  }, [showTipsFor])


  const [zoom, setZoom] = useState(appZoom)
  useEffect(() => {
    const h = () => { setIsMobile(window.innerWidth < 860); setZoom(appZoom()); if (window.innerWidth >= 860) setMenuOpen(false) }
    window.addEventListener('resize', h)
    return () => window.removeEventListener('resize', h)
  }, [])

  const sProps = { profile, subject, onChangeSubject, onSwitchSubject, subscriptions, fullAccess, onSignOut, theme, onToggleTheme }
  const shell = shellColors(theme)

  // One screen tall in the shell's own (zoomed) CSS pixels.
  const screenH = zoom === 1 ? '100vh' : `calc(100vh / ${zoom})`

  return (
    <>
    {/* Desktop: the sidebar sits on the window colour and the page is an inset
        sheet beside it. Phones: the page fills the screen. Wide screens draw
        the whole shell at appZoom(). */}
    <div style={{ display: 'flex', minHeight: isMobile ? '100dvh' : screenH, height: isMobile ? (fit ? '100dvh' : 'auto') : screenH, overflow: isMobile && !fit ? 'visible' : 'hidden', background: isMobile ? t.bg : shell.bg, zoom }}>
      <style>{`@font-face{font-family:'Sifonn Pro';src:url('/SIFONN_PRO.otf') format('opentype');font-display:swap;}@keyframes slideIn{from{transform:translateX(-100%)}to{transform:translateX(0)}}@media(max-width:860px){.qs-right-col{height:auto!important;overflow:visible!important}}@media(min-width:860px){.gf-panel .tutor-desktop-sidebar,.gf-panel .td-main{height:100%!important}}`}</style>

      {!isMobile && (
        <div style={{ width: 244, flexShrink: 0, position: 'sticky', top: 0, height: screenH, zIndex: 10 }}>
          <SidebarContent {...sProps} />
        </div>
      )}

      {isMobile && menuOpen && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 999 }}>
          <div onClick={() => setMenuOpen(false)} style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)' }} />
          <div style={{ position: 'absolute', top: 0, left: 0, width: 272, height: '100dvh', animation: 'slideIn 0.25s ease', zIndex: 1000, boxShadow: shell.menuShadow }}>
            <SidebarContent {...sProps} onClose={() => setMenuOpen(false)} />
          </div>
        </div>
      )}

      <div className="gf-panel" style={{
        flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: isMobile && !fit ? '100dvh' : 0, overflow: isMobile && !fit ? 'visible' : 'hidden',
        ...(isMobile ? {} : { background: t.bg, margin: '8px 8px 8px 0', borderRadius: 12, border: `1px solid ${shell.line}` }),
      }}>
        {studyPhone && <PhoneBar theme={theme} home={location.pathname === '/start'} />}
        {isMobile && !fit && !studyPhone && (
          <div style={{ position: 'sticky', top: 0, zIndex: 100, height: 52, boxSizing: 'border-box', background: t.bg, borderBottom: `1px solid ${t.border}`, padding: '0 12px 0 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexShrink: 0 }}>
            <button onClick={() => setMenuOpen(true)} aria-label="Open menu" style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: 8, margin: '0 -4px 0 -8px', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ width: 20, height: 2, background: t.text, borderRadius: 2 }} />
              <div style={{ width: 14, height: 2, background: t.text, borderRadius: 2 }} />
              <div style={{ width: 20, height: 2, background: t.text, borderRadius: 2 }} />
            </button>
            <button type="button" onClick={() => navigate('/home')} aria-label="gradefarm home" style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: FONT_D, fontSize: 17, letterSpacing: 1, flex: 1 }}>
              <span style={{ color: t.text }}>grade</span><span style={{ color: GOLD }}>farm.</span>
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button onClick={onToggleTheme} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} style={{ width: 40, height: 40, background: 'transparent', border: 'none', cursor: 'pointer', display: 'grid', placeItems: 'center', color: t.goldText }}>
                {theme === 'dark' ? <Moon size={19} aria-hidden="true" /> : <Sun size={19} aria-hidden="true" />}
              </button>
              <button type="button" onClick={() => navigate('/my-account')} aria-label="Your account" style={{ width: 40, height: 40, border: 'none', background: 'none', padding: 0, cursor: 'pointer', display: 'grid', placeItems: 'center' }}>
                <span style={{ width: 30, height: 30, borderRadius: '50%', background: GOLD, display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 800, color: 'var(--t-onAccent)', fontFamily: FONT_B }}>
                  {profile.display_name[0].toUpperCase()}
                </span>
              </button>
            </div>
          </div>
        )}
        <LiveLessonBanner profile={profile} theme={theme} />
        <ParentConsentBanner profile={profile} theme={theme} onProfileUpdated={onProfileUpdated} />
        <SectionTabs theme={theme} subject={subject} phone={studyPhone} />
        <div style={{ flex: isMobile && !fit ? '0 0 auto' : 1, minHeight: isMobile && !fit ? 'auto' : 0, overflow: isMobile && !fit ? 'visible' : 'hidden', display: 'flex', flexDirection: 'column' }}>
          <Suspense fallback={<RouteFallback theme={theme} />}>{children}</Suspense>
        </div>
      </div>
    </div>
    {/* Outside the zoom: the tips line their highlight up with on-screen positions. */}
    {tips && <PageTips key={tips.page} steps={tips.steps} theme={theme} onClose={() => setTips(null)} />}
    </>
  )
}

// ── Main App ──────────────────────────────────────────────────────────────────
// ── AppShellScreens — screens stay mounted once opened, toggled via display:none ───
// This prevents unmount/remount on tab switch — no reload flashes, state preserved.
// A screen isn't mounted until it's first opened, so landing on the Question
// Bank doesn't also load History, the leaderboard, Titan AI's quota, etc.
function AppShellScreens({
  profile, questions, struggleMap, setStruggleMap, subject,
  onStartSession, onChangeSubject, onSwitchSubject, subscriptions, fullAccess, onSignOut, theme, onToggleTheme, palette, onChoosePalette, quizSubtopics, setQuizSubtopics,
  assignmentsVersion, lastSessionAt, onOpenLearn,
  onReplayFeatureTour,
  onProfileUpdated,
  // learn state
  phase, setPhase, topic, setTopic, messages, setMessages,
  interests, setInterests, docContext, setDocContext, docName, setDocName,
  questionContext, setQuestionContext, onConsolidate,
  learnRequest, setLearnRequest,
  onUpgrade,
}) {
  const navigate   = useNavigate()
  const location   = useLocation()
  const screen     = location.pathname.replace('/', '') // e.g. 'question-bank'
  const commonProps = { theme, onToggleTheme, palette, onChoosePalette }
  const learnState  = { phase, setPhase, topic, setTopic, messages, setMessages, interests, setInterests, docContext, setDocContext, docName, setDocName, questionContext, setQuestionContext, onConsolidate, learnRequest, setLearnRequest }
  const openInLearn = (request) => { setLearnRequest({ ...request, at: Date.now() }); navigate('/learn') }
  const shellProps  = { ...commonProps, profile, subject, onChangeSubject, onSwitchSubject, subscriptions, fullAccess, onSignOut, onProfileUpdated }
  const GOLD = 'var(--t-accent)'
  const FONT_B = "'Plus Jakarta Sans', sans-serif"

  const onLessons = LESSON_PATHS.includes(location.pathname)
  const onPortal = PORTAL_PATHS.includes(location.pathname)
  const hasTutoring = useHasTutoring(profile?.id)
  const show = (s) => screen === s ? { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'visible' } : { display: 'none' }
  const opened = useRef(new Set())
  opened.current.add(screen)
  const wasOpened = (s) => opened.current.has(s)
  // Re-checked when the window changes size, so turning a tablet from portrait
  // to landscape on Home (the phone menu) moves on to the Question Bank.
  const [wide, setWide] = useState(() => window.innerWidth >= 860)
  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= 860)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Writing workspace — only for subjects with Writing switched on.
  const writingSubject = writingSubjectFor(subject)
  const onWriting = screen === 'writing' || screen.startsWith('writing/')
  if (onWriting && !writingSubject) return <Navigate to="/question-bank" replace />
  if (screen === 'writing') return <Navigate to="/writing/essay" replace />
  // The study plan is now "This week's plan" on the Progress overview.
  if (screen === 'study-plan') return <Navigate to="/my-progress" replace />
  // Home is the phone menu; wider screens have the sidebar instead.
  if (screen === 'start' && wide) return <Navigate to="/question-bank" replace />

  return (
    <AppShell {...shellProps}>
      {writingSubject && (
        <div style={onWriting ? { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 } : { display: 'none' }}>
          <WritingScreen subject={writingSubject} profile={profile} theme={theme} onBack={onChangeSubject} />
        </div>
      )}
      {screen === 'start' && <div style={show('start')}>
        <PhoneHome theme={theme} profile={profile} subject={subject} onChangeSubject={onChangeSubject} />
      </div>}
      {wasOpened('question-bank') && <div style={show('question-bank')}>
        <HomeScreen {...commonProps}
          profile={profile} struggleMap={struggleMap}
          questions={questions} subject={subject}
          assignmentsVersion={assignmentsVersion}
          onProfileUpdated={onProfileUpdated}
          onStartSession={onStartSession} />
      </div>}
      {wasOpened('learn') && <div style={show('learn')}>
        <LearnScreen key={subject?.id || 'none'} {...commonProps} {...learnState}
          profile={profile} struggleMap={struggleMap}
          questions={questions} subject={subject} onUpgrade={onUpgrade}
          onBack={() => navigate('/question-bank')} />
      </div>}
      {wasOpened('leaderboard') && <div style={show('leaderboard')}>
        <LeaderboardScreen {...commonProps} profile={profile} embedded />
      </div>}
      {wasOpened('my-progress') && <div style={show('my-progress')}>
        <ProfileScreen {...commonProps}
          profile={profile} questions={questions} subject={subject}
          struggleMap={struggleMap} embedded
          onStartSession={onStartSession} onProfileUpdated={onProfileUpdated}
          onOpenLesson={(lessonTopic) => openInLearn({ type: 'lesson', topic: lessonTopic })} />
      </div>}
      {wasOpened('my-stats') && <div style={show('my-stats')}>
        {isGamsatSubject(subject) ? <div style={{ padding: '18px 16px' }}><GamsatFeedback mode="student" onStartSession={onStartSession} /></div> : <ProfileScreen {...commonProps} view="stats"
          profile={profile} questions={questions} subject={subject}
          struggleMap={struggleMap} embedded
          onStartSession={onStartSession}
          onOpenLesson={(lessonTopic) => openInLearn({ type: 'lesson', topic: lessonTopic })} />}
      </div>}
      <div style={onPortal ? show(screen) : { display: 'none' }}>
        <StudentPortalScreen profile={profile} theme={theme} active={onPortal} hasTutoring={hasTutoring} onStartSession={onStartSession} />
      </div>
      <div style={onLessons ? show(screen) : { display: 'none' }}>
        <StudentLessonsScreen theme={theme} active={onLessons} />
      </div>
      {wasOpened('history') && <div style={show('history')}>
        <HistoryScreen {...commonProps} profile={profile} subject={subject} questions={questions} embedded
          active={screen === 'history'} onStartSession={onStartSession}
          onOpenChat={(id) => openInLearn({ type: 'chat', id })}
          onOpenLesson={(lessonTopic) => openInLearn({ type: 'lesson', topic: lessonTopic })} />
      </div>}
      {wasOpened('my-account') && <div style={show('my-account')}>
        <AccountScreen {...commonProps} profile={profile} onSignOut={onSignOut} onChangeSubject={onChangeSubject} onReplayFeatureTour={onReplayFeatureTour} onProfileUpdated={onProfileUpdated} />
      </div>}
    </AppShell>
  )
}

function gfTutorialStorageKey(userId) {
  return `gf-tutorial-done-${userId}`
}

/** Persist tutorial completion client-side so auth/session refreshes cannot resurrect the tour. */
function mergeTutorialFromStorage(userId, prof) {
  if (!prof || !userId) return prof
  try {
    const stored = localStorage.getItem(gfTutorialStorageKey(userId))
    if (stored && !prof.app_tutorial_completed_at) {
      return { ...prof, app_tutorial_completed_at: stored }
    }
  } catch (_) {}
  return prof
}

function RouteFallback({ theme }) {
  const t = THEMES[theme] || {}
  return (
    <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: t.bg }}>
      <InfinityLoader size={48} />
    </div>
  )
}

/** 'dark' or 'light' from the device's own setting, following it if it changes. */
function useSystemTheme() {
  const query = '(prefers-color-scheme: dark)'
  const [dark, setDark] = useState(() => { try { return window.matchMedia(query).matches } catch { return false } })
  useEffect(() => {
    let m
    try { m = window.matchMedia(query) } catch { return undefined }
    const onChange = (e) => setDark(e.matches)
    m.addEventListener?.('change', onChange)
    return () => m.removeEventListener?.('change', onChange)
  }, [])
  return dark ? 'dark' : 'light'
}

function AppInner() {
  const navigate = useNavigate()
  const location = useLocation()
  const [user, setUser]                       = useState(null)
  const [profile, setProfile]                 = useState(null)
  // Sound effects follow the signed-in account (Account → Preferences).
  useEffect(() => { applySoundsSetting(profile?.sounds_enabled) }, [profile?.sounds_enabled])
  // The bank and the subject it belongs to (lib/subjectBank.js); `questions`
  // below is empty until the chosen subject's own bank has loaded.
  const [bank, setBank]                       = useState(emptyBank)
  const [struggleMap, setStruggleMap]         = useState({})
  const [loading, setLoading]                 = useState(true)
  const [bootstrapped, setBootstrapped]       = useState(false)
  const [selectedSubject, setSelectedSubject] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('gf-subject'))
      // Standalone Writing tiles were retired; Writing now lives inside a subject.
      return stored && stored.type !== 'writing' ? stored : null
    } catch { return null }
  })
  const questions = bankForSubject(bank, selectedSubject?.id)
  const storeBank = (subjectId, qs) => setBank(storedBank(subjectId, qs))
  // In-place changes (answers revealed, questions added) to the bank in hand.
  const updateQuestions = (fn) => setBank(b => ({ ...b, questions: fn(b.questions) }))
  const [showAuth, setShowAuth]               = useState(false)
  // The student's palette (lib/theme.js PALETTES); `theme` is its base mode,
  // 'dark' or 'light', which the rest of the app goes by. Before palettes the
  // choice was only light / dark, kept as gf-theme.
  const [palette, setPalette]                 = useState(() => {
    try {
      const saved = localStorage.getItem('gf-palette') || localStorage.getItem('gf-theme')
      return paletteById(saved) ? saved : 'light'
    } catch { return 'light' }
  })
  setActivePalette(palette) // before anything below reads THEMES
  const theme = modeOf(palette)
  // The public site (home, features, pricing) has no switch: it follows the device's light / dark setting.
  const siteTheme = useSystemTheme()
  // Every theme token as a CSS variable (--t-bg, --t-text, ...), plus the ink
  // colour as an RGB triple for translucent lines and fills, so screens can
  // style with var() and follow light and dark without their own palettes.
  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.dataset.palette = palette
    for (const [key, value] of Object.entries(THEMES[theme])) root.style.setProperty(`--t-${key}`, value)
    root.style.setProperty('--ink-rgb', theme === 'dark' ? '255,255,255' : '12,16,55')
  }, [theme, palette])
  const [subscriptions, setSubscriptions]     = useState([])
  const [subscriptionsLoaded, setSubscriptionsLoaded] = useState(false)

  const refreshSubscriptions = async () => {
    try {
      const subs = await getSubscriptions(user.id)
      setSubscriptions(subs)
      setSubscriptionsLoaded(true)
    } catch (e) {
      notifyError(e, 'Could not refresh your subjects. Please try again.', { source: 'refreshSubscriptions' })
    }
  }

  // Tutors and admins see every subject. Students need a grant, a paid subject
  // or their one free subject (limited questions per day).
  const hasFullAccess = !!(profile?.is_admin || profile?.is_tutor)
  const selectedAccess = selectedSubject ? subjectAccess(subscriptions, selectedSubject, hasFullAccess) : 'none'
  const subjectLocked = subscriptionsLoaded && !!selectedSubject && selectedAccess === 'none'

  // Today's free-question count while the free subject is open: { used, limit }.
  const [freeQuota, setFreeQuota] = useState(null)
  useEffect(() => {
    if (selectedAccess !== 'free') { setFreeQuota(null); return }
    let cancelled = false
    getFreeQuestionUsage()
      .then(q => { if (!cancelled) setFreeQuota(q) })
      .catch(() => { if (!cancelled) setFreeQuota({ used: 0, limit: 20 }) })
    return () => { cancelled = true }
  }, [selectedAccess, selectedSubject?.id, user?.id])
  // The upgrade pop-up (UpgradeSheet), opened where a free student runs out:
  // { doneLabel, onDone } says where "You're in" takes them back to. Subjects
  // that aren't curricula go to the plan builder, as before.
  const [upgradeCtx, setUpgradeCtx] = useState(null)
  const upgradeCurriculumId = String(selectedSubject?.id || '').startsWith('curriculum_') ? selectedSubject.id.slice('curriculum_'.length) : null
  const openUpgrade = useCallback((ctx = {}) => {
    if (upgradeCurriculumId && selectedAccess !== 'full') setUpgradeCtx(ctx)
    else navigate('/get-access', { state: { subject: selectedSubject } })
  }, [upgradeCurriculumId, selectedAccess, selectedSubject]) // eslint-disable-line react-hooks/exhaustive-deps
  // Load the offer while they study, so the pop-up opens on the right price.
  useEffect(() => {
    if (user && selectedAccess === 'free') prefetchUpgrade(user.id).catch(() => {})
  }, [user?.id, selectedAccess]) // eslint-disable-line react-hooks/exhaustive-deps
  const onUpgraded = async () => {
    await refreshSubscriptions()
    window.dispatchEvent(new Event('gradefarm:upgraded'))
  }

  const onFreeQuestionAnswered = useCallback(() => {
    setFreeQuota(q => (q ? { ...q, used: q.used + 1 } : q))
    countFreeQuestion().then(r => setFreeQuota({ used: r.used, limit: r.limit })).catch(() => {})
  }, [])

  // Diagnostics on tutor-included subjects. One that isn't done (or waived)
  // stands in front of practising that subject; its questions are written in
  // the background as soon as we know about it, so they're usually ready by
  // the time the student gets there.
  const [myDiagnostics, setMyDiagnostics] = useState([])
  const [diagnosticsLoaded, setDiagnosticsLoaded] = useState(false)
  const refreshDiagnostics = useCallback(async () => {
    try { setMyDiagnostics(await fetchMyDiagnostics()) } catch {}
    setDiagnosticsLoaded(true)
  }, [])
  const isStudent = !!(user && profile && !profile.is_tutor && !profile.is_admin)
  useEffect(() => { if (isStudent) refreshDiagnostics() }, [isStudent, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const preparing = useRef(new Set())
  useEffect(() => {
    const todo = myDiagnostics.filter(d => d.status === 'pending' && !d.ready && !preparing.current.has(d.token))
    if (!todo.length) return
    todo.forEach(d => preparing.current.add(d.token))
    ;(async () => {
      for (const d of todo) await prepareDiagnostic(d.token).catch(() => {}) // the diagnostic page retries
    })()
  }, [myDiagnostics])
  const selectedCurriculumId = String(selectedSubject?.id || '').replace(/^curriculum_/, '')
  const diagnosticDue = isStudent && selectedCurriculumId
    ? myDiagnostics.find(d => d.status === 'pending' && d.curriculum_id === selectedCurriculumId) || null
    : null

  // Signed in after starting from a tutor invite: accept it straight away,
  // wherever sign-up or sign-in left them (onboarding, Home, …), so the
  // subjects it includes are unlocked before they pick one. Not a redirect:
  // sign-up navigates on to onboarding by itself and would win that race.
  // On the invite page itself, the page does it.
  const acceptingInvite = useRef(false)
  useEffect(() => {
    if (!user || !profile || acceptingInvite.current) return
    const token = pendingInvite()
    if (!token || location.pathname.startsWith('/invite/')) return
    acceptingInvite.current = true
    respondToInvite(token, true)
      .then(async (res) => {
        clearPendingInvite()
        await Promise.all([refreshSubscriptions(), refreshDiagnostics()])
        const subjects = res?.subjects || []
        notify.success(subjects.length
          ? `You're in! ${subjects.join(', ')} ${subjects.length > 1 ? 'are' : 'is'} included with your tutoring.`
          : `You're in! ${res?.tutor_name || 'Your tutor'} is now your tutor.`)
        if (res?.subjectError) notify.error(res.subjectError)
      })
      .catch(() => {
        // Wrong account, expired, cancelled…: the invite page says which.
        clearPendingInvite()
        navigate(`/invite/${encodeURIComponent(token)}`)
      })
      .finally(() => { acceptingInvite.current = false })
  }, [user, profile, location.pathname]) // eslint-disable-line react-hooks/exhaustive-deps

  // Signed in after picking a paid subject on the pricing page: on to Stripe
  // Checkout for it, before onboarding (which picks up again on the way back).
  // If it can't open, the plan is kept and Get Access offers it again (after
  // onboarding, for a new account), so they don't land on the free plan.
  const [openingCheckout, setOpeningCheckout] = useState(false)
  useEffect(() => {
    if (!user || !profile || profile.is_tutor || user.user_metadata?.signup_path === 'tutor') return
    const plan = takePendingCheckout()
    if (!plan) return
    setOpeningCheckout(true)
    startCheckout(plan)
      .then((result) => {
        if (!result.hasPlan) return // the browser is on its way to Stripe
        setOpeningCheckout(false)
        // Already on a plan: Get Access adds them to it.
        navigate('/get-access', { state: { plan } })
      })
      .catch((e) => {
        setOpeningCheckout(false)
        rememberCheckoutRetry(plan, e?.message || "Checkout couldn't open.")
        if (profile.onboarding_completed) navigate('/get-access')
        else notify.error("Checkout didn't open, so you haven't been charged. We've kept your plan for after these questions.")
      })
  }, [user, profile]) // eslint-disable-line react-hooks/exhaustive-deps

  // Back from Stripe Checkout (?checkout=success&session_id=… or ?checkout=cancelled).
  useEffect(() => {
    if (!user) return
    const params = new URLSearchParams(location.search)
    const checkout = params.get('checkout')
    if (!checkout) return
    const sessionId = params.get('session_id')
    navigate(location.pathname, { replace: true })
    if (checkout === 'cancelled') {
      notify.info("Checkout cancelled. You haven't been charged.")
      return
    }
    if (checkout === 'success' && sessionId) {
      syncCheckout(sessionId)
        .catch(() => {}) // the Stripe webhook records it too
        .finally(async () => {
          await refreshSubscriptions()
          notify.success("You're in! Your new subject is unlocked.")
        })
    }
  }, [user, location.search]) // eslint-disable-line react-hooks/exhaustive-deps

  // Lifted Learn state — survives route changes
  const [learnPhase,      setLearnPhase]      = useState('setup')
  // Open a saved chat or lesson in Learn from elsewhere: { type: 'chat', id } | { type: 'lesson', topic }.
  const [learnRequest,    setLearnRequest]    = useState(null)
  const [learnTopic,      setLearnTopic]      = useState('')
  const [learnMessages,   setLearnMessages]   = useState([])
  const [learnInterests,  setLearnInterests]  = useState(null)
  // Titan beside a practice question (components/TitanDock.jsx).
  const [titanRequest, setTitanRequest] = useState(null)
  const [titanOpen, setTitanOpen] = useState(false)
  // A new practice session starts without the pane; the chat is still in History.
  useEffect(() => {
    if (location.pathname !== '/quiz') { setTitanOpen(false); setTitanRequest(null) }
  }, [location.pathname])
  const [learnDocContext, setLearnDocContext]  = useState('')
  const [learnDocName,    setLearnDocName]    = useState('')

  // Titan AI bridge state
  const [questionContext,     setQuestionContext]     = useState(null)  // set from QuizScreen, consumed by LearnScreen

  // Learn's open chat belongs to one subject: switching subject starts Learn
  // afresh, so a Chemistry chat isn't offered as "Carry on" in Maths.
  const learnSubjectRef = useRef(selectedSubject?.id ?? null)
  useEffect(() => {
    const id = selectedSubject?.id ?? null
    if (learnSubjectRef.current === id) return
    learnSubjectRef.current = id
    setLearnPhase('setup')
    setLearnMessages([])
    setLearnTopic('')
    setLearnDocContext('')
    setLearnDocName('')
    setQuestionContext(null)
    setLearnRequest(null)
  }, [selectedSubject?.id])
  // A short "Consolidate — practice this topic" round started from Titan AI:
  // { label, subtopics, canReturn }, consumed by QuizScreen.
  const [consolidation, setConsolidationState] = useState(null)
  // The round and the quiz to go back to after it, mirrored in a ref: the quiz
  // screen ends a round from its unmount cleanup, which can run with props
  // from before a reset (sign-out, a new session) and must then do nothing.
  const consolidationRef = useRef({ active: null, saved: null })
  const setConsolidation = (next, saved = null) => {
    consolidationRef.current = { active: next, saved: next ? saved : null }
    setConsolidationState(next)
  }

  // Lifted Quiz state — persists across tab switches
  const [quizQ,           setQuizQ]           = useState(null)
  const [quizSelected,    setQuizSelected]    = useState(null)
  const [quizShowAns,     setQuizShowAns]     = useState(false)
  const [quizCorrect,     setQuizCorrect]     = useState(null)
  const [quizEarnedXP,    setQuizEarnedXP]    = useState(0)
  const [quizStreak,      setQuizStreak]      = useState(0)
  const [quizSessionXP,   setQuizSessionXP]   = useState(0)
  const [quizResults,     setQuizResults]     = useState([])
  const [quizAnswered,    setQuizAnswered]     = useState([])
  const [quizQNumber,     setQuizQNumber]     = useState(1)
  const [quizAiTip,       setQuizAiTip]       = useState('')
  const [quizLoadingTip,  setQuizLoadingTip]  = useState(false)
  const [quizMode,        setQuizMode]        = useState('new')
  const [quizSubtopics,   setQuizSubtopics]   = useState([])
  const [quizReviewIds,   setQuizReviewIds]   = useState([])
  // The student chose to skip the questions due back for review this session
  // ("Skip reviews" in the quiz); every new session starts with them again.
  const [quizSkipDue,     setQuizSkipDue]     = useState(false)
  const [quizSessionId,   setQuizSessionId]   = useState(null)
  const [quizRemediationMode,      setQuizRemediationMode]      = useState(false)
  const [quizRemediationStreak,    setQuizRemediationStreak]    = useState(0)
  const [quizRemediationTarget,    setQuizRemediationTarget]    = useState(3)
  const [quizRemediationQueue,     setQuizRemediationQueue]     = useState([])
  const [quizRemediationStatus,    setQuizRemediationStatus]    = useState('idle')
  const [quizRemediationSource,    setQuizRemediationSource]    = useState('prebuilt')
  const [quizRemediationConcept,   setQuizRemediationConcept]   = useState(null)
  const [quizRemediationParentId,  setQuizRemediationParentId]  = useState(null)
  const [quizRemediationOriginalQ, setQuizRemediationOriginalQ] = useState(null)
  const [quizRemediationUsedIds,   setQuizRemediationUsedIds]   = useState([])
  const [quizRemediationWrongCount, setQuizRemediationWrongCount] = useState(0)
  const [activeAssignment, setActiveAssignment] = useState(null)
  const [quizExamMode, setQuizExamMode] = useState(false)
  const [quizTimerSeconds, setQuizTimerSeconds] = useState(0)
  // Exam mode only: the session ends after this many questions (0 = no limit).
  const [quizQuestionLimit, setQuizQuestionLimit] = useState(0)
  // Multiple choice ('mcq'), short answer ('saq') or 'mixed', from the session builder.
  const [quizFormat, setQuizFormat] = useState('mixed')
  const quizQuestions = useMemo(() => filterByFormat(questions, quizFormat), [questions, quizFormat])
  const [quizFinished, setQuizFinished] = useState(false)
  // A quiz lives only in memory: one opened after a reload (or a tab the browser
  // discarded) has no subject, topics or questions, so /quiz sends it to Practice.
  const [quizStarted, setQuizStarted] = useState(false)
  const [quizSessionTip, setQuizSessionTip] = useState('')
  const [quizSessionTipLoading, setQuizSessionTipLoading] = useState(false)
  const [lastSessionAt, setLastSessionAt] = useState(null)
  const [assignmentsVersion, setAssignmentsVersion] = useState(0)

  // Choose a palette (Make gradefarm yours, Account → Appearance); remembered on this device.
  const choosePalette = (id) => {
    if (!paletteById(id)) return
    setPalette(id)
    try { localStorage.setItem('gf-palette', id); localStorage.setItem('gf-theme', modeOf(id)) } catch {}
  }
  // The light / dark switch: from any palette to plain Light or Dark.
  const toggleTheme = () => choosePalette(theme === 'dark' ? 'light' : 'dark')

  const t = THEMES[theme]

  useEffect(() => {
    document.body.style.background = t.bg
    document.body.style.margin = '0'
    document.body.style.padding = '0'
  }, [t.bg])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null)
      if (!session?.user) { setLoading(false); setBootstrapped(true) }
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null)
      if (!session?.user) { setProfile(null); setLoading(false); setBootstrapped(true) }
      // A reset link that came back to the site root (redirect URL not allow-listed) still lands here.
      if (event === 'PASSWORD_RECOVERY' && window.location.pathname !== '/reset-password') navigate('/reset-password', { replace: true })
    })
    return () => subscription.unsubscribe()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Once someone is signed in, fetch the study screens' code in idle time so
  // the first tab switch doesn't wait on the network.
  useEffect(() => { if (user?.id) prefetchStudyScreens() }, [user?.id])

  // Load managed curriculum topics cache on login so the student-facing quiz
  // can look up topic codes for bank exhaustion / infinite question generation.
  useEffect(() => {
    if (!user?.id) return
    refreshManagedTopicsCache(loadManagedCurriculaTopics).catch(() => {})
  }, [user?.id])

  useEffect(() => {
    if (!user?.id) return
    setLoading(true)
    Promise.all([getProfile(user.id), getStruggleMap(user.id)])
      .then(([prof, map]) => {
        const merged = mergeTutorialFromStorage(user.id, prof)
        setProfile(merged)
        setStruggleMap(map)
        setLoading(false)
        setBootstrapped(true)
        if (prof) getSubscriptions(user.id).then(subs => {
          setSubscriptions(subs)
          setSubscriptionsLoaded(true)
          // Evict a persisted subject the user no longer has access to (tutors and admins have every subject).
          const stored = (() => { try { return JSON.parse(localStorage.getItem('gf-subject')) } catch { return null } })()
          if (!keepSavedSubject(stored, subs, !!(prof.is_admin || prof.is_tutor))) {
            localStorage.removeItem('gf-subject')
            setSelectedSubject(null)
          }
        }).catch(() => { setSubscriptionsLoaded(true) })
      })
      .catch(() => { setLoading(false); setBootstrapped(true) })
  }, [user?.id])

  // A subject tile saved in localStorage can be stale (renamed subject, feature
  // switches changed in admin). Refresh it from the curricula table once.
  useEffect(() => {
    const id = selectedSubject?.id
    if (typeof id !== 'string' || !id.startsWith('curriculum_')) return
    let cancelled = false
    fetchLiveCurricula()
      .then(cs => {
        const fresh = cs.map(curriculumToSubjectTile).find(tile => tile.id === id)
        if (cancelled || !fresh) return
        const staleTile = selectedSubject
        setSelectedSubject(prev => (prev?.id === id ? { ...prev, ...fresh } : prev))
        try { localStorage.setItem('gf-subject', JSON.stringify(fresh)) } catch { /* storage unavailable */ }
        // The bank was loaded with the saved tile, which decides whether
        // written-answer questions are in it. If that switch changed, load it again.
        if (!!staleTile?.features?.written_answers !== !!fresh.features?.written_answers) {
          questionsLoad.current = { key: null, promise: null }
          const reload = loadQuestions(fresh)
          reload
            .then(qs => { if (!cancelled && questionsLoad.current.promise === reload) storeBank(fresh.id, qs) })
            .catch(() => {})
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [selectedSubject?.id])

  // One request per subject bank (they run to ~1 MB): picking a subject, the
  // reload effect below and the tile refresh above all ask for the same bank.
  const questionsLoad = useRef({ key: null, promise: null })
  const loadQuestions = useCallback((tile) => {
    const key = tile?.id ?? null
    if (questionsLoad.current.key !== key || !questionsLoad.current.promise) {
      const promise = getQuestionsForSubjectTile(tile)
      promise.catch(() => { if (questionsLoad.current.promise === promise) questionsLoad.current = { key: null, promise: null } })
      questionsLoad.current = { key, promise }
    }
    return questionsLoad.current.promise
  }, [])
  const clearQuestions = () => {
    questionsLoad.current = { key: null, promise: null }
    setBank(emptyBank())
  }

  // Load the chosen subject's bank whenever the one in hand isn't its own: a
  // subject remembered from last time, or a switch however it happened
  // (signed in only; the question bank is not readable signed out).
  useEffect(() => {
    if (!user?.id || !selectedSubject || bank.subjectId === selectedSubject.id) return
    // Only the latest load for this subject wins (the tile refresh above may start a newer one).
    const subjectId = selectedSubject.id
    const load = loadQuestions(selectedSubject)
    load
      .then(qs => { if (questionsLoad.current.promise === load) storeBank(subjectId, qs) })
      .catch(() => {})
  }, [user?.id, selectedSubject?.id, bank.subjectId]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectSubject = async (subject) => {
    setSelectedSubject(subject)
    localStorage.setItem('gf-subject', JSON.stringify(subject))
    try {
      const qs = await loadQuestions(subject)
      // A quicker second choice wins.
      if (questionsLoad.current.key === subject.id) storeBank(subject.id, qs)
    } catch { /* the bank stays empty, never another subject's */ }
    navigate('/home')
  }

  // Account › Show page tips again: every page shows its tips again.
  const handleReplayFeatureTour = useCallback(async () => {
    if (!profile?.id) return
    await resetTips(profile)
    setProfile(prev => (prev ? { ...prev, tours_seen: {} } : prev))
    navigate('/question-bank')
  }, [profile, navigate])

  const handleSignOut = async () => {
    await signOut()
    setMyDiagnostics([])
    setDiagnosticsLoaded(false)
    setSelectedSubject(null)
    localStorage.removeItem('gf-subject')
    clearQuestions()
    // Nothing of this account may carry over to the next one on this device.
    setStruggleMap({})
    setSubscriptions([])
    setSubscriptionsLoaded(false)
    setFreeQuota(null)
    setActiveAssignment(null)
    setLastSessionAt(null)
    setLearnPhase('setup')
    setLearnMessages([])
    setLearnTopic('')
    setLearnInterests(null)
    setLearnDocContext('')
    setLearnDocName('')
    setQuestionContext(null)
    setConsolidation(null)
    setQuizQ(null)
    setQuizSelected(null)
    setQuizShowAns(false)
    setQuizCorrect(null)
    setQuizEarnedXP(0)
    setQuizStreak(0)
    setQuizAiTip('')
    setQuizLoadingTip(false)
    setQuizResults([])
    setQuizAnswered([])
    setQuizQNumber(1)
    setQuizSessionXP(0)
    setQuizMode('new')
    setQuizReviewIds([])
    setQuizSkipDue(false)
    setQuizFinished(false)
    setQuizSessionTip('')
    setQuizSessionTipLoading(false)
    setQuizSubtopics([])
    setQuizExamMode(false)
    setQuizTimerSeconds(0)
    setQuizQuestionLimit(0)
    setQuizFormat('mixed')
    setQuizRemediationMode(false)
    setQuizRemediationStreak(0)
    setQuizRemediationTarget(3)
    setQuizRemediationQueue([])
    setQuizRemediationStatus('idle')
    setQuizRemediationSource('prebuilt')
    setQuizRemediationConcept(null)
    setQuizRemediationParentId(null)
    setQuizRemediationOriginalQ(null)
    setQuizRemediationUsedIds([])
    setQuizRemediationWrongCount(0)
    navigate('/home', { replace: true })
  }

  // Leaving a subject: drop its questions and any quiz in progress.
  const resetSubjectSession = () => {
    setConsolidation(null)
    clearQuestions()
    setQuizQ(null)
    setQuizSelected(null)
    setQuizShowAns(false)
    setQuizCorrect(null)
    setQuizEarnedXP(0)
    setQuizResults([])
    setQuizAnswered([])
    setQuizQNumber(1)
    setQuizSessionXP(0)
    setQuizMode('new')
    setQuizReviewIds([])
    setQuizSkipDue(false)
    setQuizFinished(false)
    setQuizSessionTip('')
    setQuizSessionTipLoading(false)
    setQuizSubtopics([])
    setQuizRemediationMode(false)
    setQuizRemediationStreak(0)
    setQuizRemediationTarget(3)
    setQuizRemediationQueue([])
    setQuizRemediationStatus('idle')
    setQuizRemediationSource('prebuilt')
    setQuizRemediationConcept(null)
    setQuizRemediationParentId(null)
    setQuizRemediationOriginalQ(null)
    setQuizRemediationUsedIds([])
    setQuizRemediationWrongCount(0)
  }

  const handleChangeSubject = () => {
    resetSubjectSession()
    setSelectedSubject(null)
    localStorage.removeItem('gf-subject')
    setSubscriptionsLoaded(false)
    navigate('/subject-picker')
  }

  /** Switch straight to another subject from the sidebar, staying on the current page (a quiz goes back to Practice). */
  const handleSwitchSubject = async (subject) => {
    if (!subject || subject.id === selectedSubject?.id) return
    resetSubjectSession()
    setSelectedSubject(subject)
    localStorage.setItem('gf-subject', JSON.stringify(subject))
    if (location.pathname === '/quiz') navigate('/question-bank')
    try {
      const qs = await loadQuestions(subject)
      // A quicker second switch wins.
      if (questionsLoad.current.key === subject.id) storeBank(subject.id, qs)
    } catch {}
  }

  const commonProps  = { theme, onToggleTheme: toggleTheme, palette, onChoosePalette: choosePalette }
  const quizState = {
    currentQ: quizQ,           setCurrentQ: setQuizQ,
    selected: quizSelected,    setSelected: setQuizSelected,
    showAns: quizShowAns,      setShowAns: setQuizShowAns,
    correct: quizCorrect,      setCorrect: setQuizCorrect,
    earnedXP: quizEarnedXP,    setEarnedXP: setQuizEarnedXP,
    streak: quizStreak,        setStreak: setQuizStreak,
    sessionXP: quizSessionXP,  setSessionXP: setQuizSessionXP,
    sessionResults: quizResults, setSessionResults: setQuizResults,
    sessionAnswered: quizAnswered, setSessionAnswered: setQuizAnswered,
    qNumber: quizQNumber,      setQNumber: setQuizQNumber,
    quizMode,                  setQuizMode,
    quizSubtopics,             setQuizSubtopics,
    reviewIds: quizReviewIds,  setReviewIds: setQuizReviewIds,
    skipDue: quizSkipDue,      setSkipDue: setQuizSkipDue,
    sessionId: quizSessionId,  setSessionId: setQuizSessionId,
    aiTip: quizAiTip,          setAiTip: setQuizAiTip,
    loadingTip: quizLoadingTip, setLoadingTip: setQuizLoadingTip,
    remediationMode: quizRemediationMode,           setRemediationMode: setQuizRemediationMode,
    remediationStreak: quizRemediationStreak,       setRemediationStreak: setQuizRemediationStreak,
    remediationTarget: quizRemediationTarget,       setRemediationTarget: setQuizRemediationTarget,
    remediationQueue: quizRemediationQueue,         setRemediationQueue: setQuizRemediationQueue,
    remediationStatus: quizRemediationStatus,       setRemediationStatus: setQuizRemediationStatus,
    remediationSource: quizRemediationSource,       setRemediationSource: setQuizRemediationSource,
    remediationConcept: quizRemediationConcept,     setRemediationConcept: setQuizRemediationConcept,
    remediationParentId: quizRemediationParentId,   setRemediationParentId: setQuizRemediationParentId,
    remediationOriginalQ: quizRemediationOriginalQ, setRemediationOriginalQ: setQuizRemediationOriginalQ,
    remediationUsedIds: quizRemediationUsedIds,     setRemediationUsedIds: setQuizRemediationUsedIds,
    remediationWrongCount: quizRemediationWrongCount, setRemediationWrongCount: setQuizRemediationWrongCount,
    finished: quizFinished, setFinished: setQuizFinished,
    sessionTip: quizSessionTip, setSessionTip: setQuizSessionTip,
    sessionTipLoading: quizSessionTipLoading, setSessionTipLoading: setQuizSessionTipLoading,
    examMode: quizExamMode,
    timerSeconds: quizTimerSeconds,
    questionLimit: quizQuestionLimit,
  }

  // Leaving a quiz mid-session is asked about in QuizScreen (End this session?).
  useEffect(() => {
    if (quizFinished && quizAnswered.length > 0) setLastSessionAt(Date.now())
  }, [quizFinished, quizAnswered.length])

  // "Make gradefarm yours" (components/ThemeCard.jsx): once, over the results
  // of a student's first finished session. Seen is kept with the page tips.
  const [themeCardClosed, setThemeCardClosed] = useState(false)
  const showThemeCard = !!(user && profile?.onboarding_completed && !profile.is_tutor && !themeCardClosed
    && quizFinished && quizAnswered.length > 0 && !seenTips(profile)['theme-card'])
  const closeThemeCard = ({ kept, previewOnly, later }) => {
    setThemeCardClosed(true)
    markTipsSeen(profile, 'theme-card').then(next => setProfile(prev => (prev ? { ...prev, tours_seen: next } : prev))).catch(() => {})
    const name = paletteById(kept)?.name || 'Light'
    notify.success(later ? 'Themes are in Account → Preferences whenever you want one.'
      : previewOnly ? `That one unlocks with your rank, so you've got ${name} for now. Change it any time in Account.`
      : `${name} it is. Change it any time in Account.`)
  }

  const learnState   = {
    phase: learnPhase,       setPhase: setLearnPhase,
    topic: learnTopic,       setTopic: setLearnTopic,
    messages: learnMessages, setMessages: setLearnMessages,
    interests: learnInterests, setInterests: setLearnInterests,
    docContext: learnDocContext, setDocContext: setLearnDocContext,
    docName: learnDocName,   setDocName: setLearnDocName,
    questionContext, setQuestionContext,
    learnRequest, setLearnRequest,
    onConsolidate: (target) => {
      if (!target?.subtopics?.length) return
      // Keep the quiz they're in to come back to after the round, minus any
      // remediation waiting on the question they asked Titan about: the round
      // is that practice, so they come back to a new question instead.
      const inProgress = !!quizQ || quizResults.length > 0
      setConsolidation(
        { label: target.label, subtopics: target.subtopics, canReturn: inProgress },
        inProgress ? { ...captureQuiz(), remediation: NO_REMEDIATION } : null,
      )
      // The round is a session of its own: new questions on just this topic,
      // outside any assignment (its answers mustn't count towards one).
      setActiveAssignment(null)
      setQuizExamMode(false)
      setQuizTimerSeconds(0)
      setQuizQuestionLimit(0)
      setQuizFormat('mixed')
      resetQuizSession()
      setQuizStarted(true)
      navigate('/quiz')
    },
  }

  // Remediation state for a quiz with none in progress.
  const NO_REMEDIATION = {
    mode: false, streak: 0, target: 3, queue: [], status: 'idle', source: 'prebuilt',
    concept: null, parentId: null, originalQ: null, usedIds: [], wrongCount: 0,
  }

  // Everything the quiz needs to carry on exactly where it was.
  const captureQuiz = () => ({
    q: quizQ, selected: quizSelected, showAns: quizShowAns, correct: quizCorrect,
    earnedXP: quizEarnedXP, streak: quizStreak, sessionXP: quizSessionXP,
    results: quizResults, answered: quizAnswered, qNumber: quizQNumber, aiTip: quizAiTip,
    mode: quizMode, subtopics: quizSubtopics, reviewIds: quizReviewIds, skipDue: quizSkipDue, sessionId: quizSessionId, examMode: quizExamMode, timerSeconds: quizTimerSeconds, questionLimit: quizQuestionLimit, format: quizFormat,
    assignment: activeAssignment, finished: quizFinished, sessionTip: quizSessionTip,
    remediation: {
      mode: quizRemediationMode, streak: quizRemediationStreak, target: quizRemediationTarget,
      queue: quizRemediationQueue, status: quizRemediationStatus, source: quizRemediationSource,
      concept: quizRemediationConcept, parentId: quizRemediationParentId,
      originalQ: quizRemediationOriginalQ, usedIds: quizRemediationUsedIds, wrongCount: quizRemediationWrongCount,
    },
  })

  const restoreQuiz = (saved) => {
    setQuizQ(saved.q)
    setQuizSelected(saved.selected)
    setQuizShowAns(saved.showAns)
    setQuizCorrect(saved.correct)
    setQuizEarnedXP(saved.earnedXP)
    setQuizStreak(saved.streak)
    setQuizSessionXP(saved.sessionXP)
    setQuizResults(saved.results)
    setQuizAnswered(saved.answered)
    setQuizQNumber(saved.qNumber)
    setQuizAiTip(saved.aiTip)
    setQuizLoadingTip(false)
    setQuizMode(saved.mode)
    setQuizSubtopics(saved.subtopics)
    setQuizReviewIds(saved.reviewIds || [])
    setQuizSkipDue(!!saved.skipDue)
    setQuizSessionId(saved.sessionId ?? null)
    setQuizExamMode(saved.examMode)
    setQuizTimerSeconds(saved.timerSeconds)
    setQuizQuestionLimit(saved.questionLimit || 0)
    setQuizFormat(saved.format || 'mixed')
    setActiveAssignment(saved.assignment)
    setQuizFinished(saved.finished)
    setQuizSessionTip(saved.sessionTip)
    setQuizSessionTipLoading(false)
    const r = saved.remediation
    setQuizRemediationMode(r.mode)
    setQuizRemediationStreak(r.streak)
    setQuizRemediationTarget(r.target)
    setQuizRemediationQueue(r.queue)
    // A queue still loading when they left was lost with the quiz screen; an
    // empty, active queue makes Next look it up again.
    setQuizRemediationStatus(r.status === 'generating' ? 'activated' : r.status)
    setQuizRemediationSource(r.source)
    setQuizRemediationConcept(r.concept)
    setQuizRemediationParentId(r.parentId)
    setQuizRemediationOriginalQ(r.originalQ)
    setQuizRemediationUsedIds(r.usedIds)
    setQuizRemediationWrongCount(r.wrongCount)
  }

  // A fresh 'new'-questions session (the quiz screen loads the first question).
  const resetQuizSession = () => {
    setQuizQ(null)
    setQuizSelected(null)
    setQuizShowAns(false)
    setQuizCorrect(null)
    setQuizEarnedXP(0)
    setQuizStreak(0)
    setQuizSessionXP(0)
    setQuizResults([])
    setQuizAnswered([])
    setQuizQNumber(1)
    setQuizAiTip('')
    setQuizLoadingTip(false)
    setQuizMode('new')
    setQuizReviewIds([])
    setQuizSkipDue(false)
    setQuizSubtopics([])
    setQuizFinished(false)
    setQuizSessionTip('')
    setQuizSessionTipLoading(false)
    setQuizRemediationMode(false)
    setQuizRemediationStreak(0)
    setQuizRemediationTarget(3)
    setQuizRemediationQueue([])
    setQuizRemediationStatus('idle')
    setQuizRemediationSource('prebuilt')
    setQuizRemediationConcept(null)
    setQuizRemediationParentId(null)
    setQuizRemediationOriginalQ(null)
    setQuizRemediationUsedIds([])
    setQuizRemediationWrongCount(0)
  }

  // End a consolidation round: back to the quiz they were in, or, if there
  // wasn't one, a normal session on the whole subject. Does nothing once the
  // round is already over.
  const endConsolidation = () => {
    const { active, saved } = consolidationRef.current
    if (!active) return
    setConsolidation(null)
    if (saved) restoreQuiz(saved)
    else resetQuizSession()
  }

  // Also while a just-signed-in user's profile loads, so the landing or sign-in
  // page doesn't flash before the redirect into the app.
  if (((!bootstrapped || (user && !profile)) && loading) || openingCheckout) return (
    <div style={{ minHeight: '100vh', background: t.bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <InfinityLoader size={48} />
    </div>
  )

  const shellProps = {
    ...commonProps,
    profile,
    subject: selectedSubject,
    onChangeSubject: handleChangeSubject,
    onSwitchSubject: handleSwitchSubject,
    subscriptions,
    fullAccess: hasFullAccess,
    onSignOut: handleSignOut,
    onProfileUpdated: (updates) => setProfile(prev => (prev ? { ...prev, ...updates } : prev)),
  }

  const onboardingDest =
    user?.user_metadata?.signup_path === 'tutor' ? '/onboarding/tutor' : '/onboarding'

  return (
    <>
    <ErrorBoundary label="app">
    <Suspense fallback={<RouteFallback theme={theme} />}>
    <Routes>
      {/* Root → landing if not logged in, dashboard if logged in */}
      <Route path="/" element={<Navigate to="/home" replace />} />
      <Route path="/terms"   element={<TermsScreen />} />
      <Route path="/privacy" element={<PrivacyScreen />} />
      <Route path="/reset-password" element={<ResetPasswordScreen {...commonProps} signedIn={!!user} />} />
      {/* Features — public, signed in or not */}
      <Route path="/features" element={<FeaturesPage theme={siteTheme} onSignIn={() => navigate('/auth')} />} />
      <Route path="/pricing" element={<PricingPage theme={siteTheme} onSignIn={() => navigate('/auth')} signedIn={!!(user && profile)} profileState={(user && profile?.state) || null} />} />
      {/* Parents of advanced Year 6 students (selective-entry prep) — public */}
      <Route path="/year-6" element={<Year6Page signedIn={!!(user && profile)} />} />
      <Route path="/selective" element={<Navigate to="/year-6" replace />} />
      {/* Free readiness check for parents, no account needed — public */}
      <Route path="/readiness-check" element={<ReadinessCheckScreen signedIn={!!(user && profile)} />} />
      <Route path="/readiness-check/report/:token" element={<ReadinessCheckScreen signedIn={!!(user && profile)} />} />

      {/* Question Lab — public preview of the multi-format question engine */}
      <Route path="/question-lab" element={<AdminRoute profile={profile}><QuestionLabScreen theme={theme} onExit={() => navigate('/admin')} /></AdminRoute>} />

      {/* Exam Mode — timed paper drawn from the subject's bank; only for subjects with exam_mode on */}
      <Route path="/exam" element={
        subjectLocked || selectedAccess === 'free'
          ? <LockedSubjectScreen subject={selectedSubject} reason={subjectLocked ? 'locked' : 'exam'} onChangeSubject={() => navigate('/question-bank')} theme={theme}
              onUpgrade={!subjectLocked && selectedAccess === 'free' ? () => openUpgrade({ doneLabel: 'Start Exam Mode' }) : null} />
        : subjectHasFeature(selectedSubject, 'exam_mode')
          ? <ExamModeScreen theme={theme} questions={questions} struggleMap={struggleMap} setStruggleMap={setStruggleMap} subject={selectedSubject} profile={profile} onExit={() => navigate('/home')} />
          : <Navigate to="/question-bank" replace />
      } />

      {/* Exam builder — a practice exam mixed from past and trial papers; only for subjects with test_maker on */}
      <Route path="/test-maker" element={<Navigate to={`/exam-builder${location.search}`} replace />} />
      <Route path="/exam-builder" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
        : subjectLocked
          ? <LockedSubjectScreen subject={selectedSubject} reason="test" onChangeSubject={() => navigate('/question-bank')} theme={theme} />
        : !subjectHasFeature(selectedSubject, 'test_maker')
          ? <Navigate to="/question-bank" replace />
        : selectedAccess === 'free'
          // The free subject: the whole builder to try, with downloading and saving behind a plan.
          ? <ExamBuilderScreen theme={theme} subject={selectedSubject} profile={profile} preview exitLabel="Practice" onExit={() => navigate('/home')} onUnlock={() => openUpgrade({ doneLabel: 'Back to my exam' })} />
          : <ExamBuilderScreen theme={theme} subject={selectedSubject} profile={profile} onExit={() => navigate('/exams')} onMark={(id) => navigate(`/exams/${id}/mark`)} onSit={(id) => navigate(`/exams/${id}/sit`)} />
      } />

      {/* Exams: the student's downloaded exams, self-marking and their scores. In AppShell, with the sidebar. */}
      {[['/exams', 'dashboard'], ['/exams/:attemptId/mark', 'mark'], ['/exams/:attemptId/sit', 'sit'], ['/exams/:attemptId', 'result']].map(([path, view]) => (
        <Route key={path} path={path} element={
          !(user && profile)
            ? <Navigate to="/home" replace />
          : selectedAccess === 'free' && view === 'dashboard' && !subjectLocked && subjectHasFeature(selectedSubject, 'test_maker')
            ? <Navigate to="/exam-builder" replace />
          : subjectLocked || selectedAccess === 'free'
            ? <LockedSubjectScreen subject={selectedSubject} reason="test" onChangeSubject={() => navigate('/question-bank')} theme={theme} />
          : subjectHasFeature(selectedSubject, 'test_maker')
            ? <AppShell {...shellProps}>
                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
                  <ExamsRoute view={view} theme={theme} subject={selectedSubject} profile={profile} navigate={navigate} />
                </div>
              </AppShell>
            : <Navigate to="/question-bank" replace />
        } />
      ))}

      {/* GAMSAT mocks: the server checks access to both GAMSAT sections. */}
      <Route path="/mocks/attempts/:attemptId" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : <AppShell {...shellProps}>
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
                <MockResults theme={theme} />
              </div>
            </AppShell>
      } />
      {['/mocks', '/mocks/:paperId/:sitting'].map(path => (
        <Route key={path} path={path} element={
          !(user && profile)
            ? <Navigate to="/home" replace />
            : <AppShell {...shellProps}>
                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
                  <MocksScreen theme={theme} />
                </div>
              </AppShell>
        } />
      ))}

      {/* AI Essay Marker — only for subjects with essay_marker on */}
      <Route path="/essay-lab" element={
        subjectHasFeature(selectedSubject, 'essay_marker')
          ? <EssayMarkerScreen theme={theme} onExit={() => navigate('/home')} />
          : <Navigate to="/question-bank" replace />
      } />

      {/* Diagnostic assessment — public, no auth required */}
      <Route path="/diagnostic/:token" element={<DiagnosticScreen {...commonProps} />} />

      {/* Consultation call — public, no auth required: book a time, then the guest's call link */}
      <Route path="/book/:token" element={<BookCallScreen {...commonProps} />} />
      <Route path="/questionnaire/:token" element={<QuestionnaireScreen {...commonProps} />} />
      <Route path="/call/:guestToken" element={<GuestCallScreen {...commonProps} />} />

      {/* Tutor invite — public; accepting needs the invited account signed in */}
      <Route path="/invite/:token" element={<InviteScreen {...commonProps} signedIn={!!(user && profile)} />} />

      {/* Landing page — public */}
      <Route path="/home" element={
        (user && profile)
          ? !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : !profile.app_tutorial_completed_at && !selectedSubject
            ? <Navigate to="/subject-picker" replace />
          : !profile.app_tutorial_completed_at && selectedSubject
            ? <Navigate to={'/question-bank'} replace />
          : <Navigate to={profile.is_tutor ? '/tutor' : studentStartPath()} replace />
          : <LandingPage theme={siteTheme} onSignIn={() => navigate('/auth')} />
      } />

      {/* Auth — public */}
      <Route path="/auth" element={
        (user && profile)
          ? !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : !profile.app_tutorial_completed_at && !selectedSubject
            ? <Navigate to="/subject-picker" replace />
          : !profile.app_tutorial_completed_at && selectedSubject
            ? <Navigate to={'/question-bank'} replace />
          : <Navigate to={profile.is_tutor ? '/tutor' : studentStartPath()} replace />
          : <AuthScreen theme={siteTheme} onAuth={(isNewUser) => navigate(isNewUser ? '/onboarding' : '/home', { replace: true })} onBack={() => navigate('/home')} />
      } />

      <Route path="/auth/tutor" element={
        (user && profile)
          ? !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : !profile.app_tutorial_completed_at && !selectedSubject
            ? <Navigate to="/subject-picker" replace />
          : !profile.app_tutorial_completed_at && selectedSubject
            ? <Navigate to={'/question-bank'} replace />
          : <Navigate to={profile.is_tutor ? '/tutor' : studentStartPath()} replace />
          : <TutorSignupScreen {...commonProps} />
      } />

      {/* Onboarding — students only (tutors use /onboarding/tutor) */}
      <Route path="/onboarding" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : profile.onboarding_completed
            ? <Navigate to="/subject-picker" replace />
          : user?.user_metadata?.signup_path === 'tutor'
            ? <Navigate to="/onboarding/tutor" replace />
            : <OnboardingScreen {...commonProps} profile={profile} userEmail={user?.user_metadata?.family_email || user?.email}
                needsPassword={user?.user_metadata?.password_set === false}
                suggestedYearLevel={subscriptions.filter(sub => sub.source === 'tutor').map(sub => yearFromStage(sub.stage)).find(Boolean) ?? null}
                // "For my child" from the email form, or from before a Google / Apple sign-up (lib/oauth.js).
                asParent={user?.user_metadata?.signup_path === 'parent' || signupAsParent()}
                parentName={user?.user_metadata?.parent_name || ''}
                onDone={async (updates = {}) => {
                try {
                  const subs = await getSubscriptions(profile.id)
                  setSubscriptions(subs)
                  setSubscriptionsLoaded(true)
                } catch {}
                setProfile(prev => ({ ...prev, ...updates, onboarding_completed: true }))
                forgetParentSignup()
                // A plan whose checkout didn't open after sign-up comes back to try again.
                navigate(checkoutRetry() ? '/get-access' : '/subject-picker', { replace: true })
              }} />
      } />

      <Route path="/onboarding/tutor" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : profile.onboarding_completed
            ? <Navigate to="/subject-picker" replace />
          : user?.user_metadata?.signup_path !== 'tutor'
            ? <Navigate to="/onboarding" replace />
          : <TutorOnboardingScreen {...commonProps} profile={profile} userEmail={user?.email} pendingApplication={user?.user_metadata?.tutor_application} onDone={() => {
              setProfile(prev => ({ ...prev, onboarding_completed: true }))
              navigate('/subject-picker', { replace: true })
            }} />
      } />

      {/* Legacy URL — in-app tour runs on real screens after subject selection */}
      <Route path="/tutorial" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : <Navigate to={selectedSubject ? ('/question-bank') : '/subject-picker'} replace />
      } />

      {/* Subject picker — logged in only */}
      <Route path="/subject-picker" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : <SubjectPicker {...commonProps} profile={profile} subscriptions={subscriptions} fullAccess={hasFullAccess} onSelect={handleSelectSubject} onGetAccess={subj => navigate('/get-access', { state: { subject: subj } })}
            onStartFree={async (subj) => {
              // Their first subject: free straight away, then into it.
              await chooseFreeSubject(String(subj.id).replace(/^curriculum_/, ''))
              await refreshSubscriptions()
              const { questionCount, ...tile } = subj // eslint-disable-line no-unused-vars
              await handleSelectSubject(tile)
            }}
            onProfileUpdated={updates => setProfile(prev => (prev ? { ...prev, ...updates } : prev))} />
      } />

      {/* Get access / purchase page */}
      {/* Set up your year: from the card on Practice (components/YearPlanCard.jsx) */}
      <Route path="/year-setup" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : !selectedSubject
            ? <Navigate to="/subject-picker" replace />
          : <YearSetupScreen {...commonProps} profile={profile} subject={selectedSubject} onDone={() => navigate('/question-bank')} />
      } />

      <Route path="/get-access" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : <GetAccessScreen {...commonProps} profile={profile} subscriptions={subscriptions} onAccessChanged={refreshSubscriptions} onStartSubject={handleSelectSubject} />
      } />

      {/* Quiz — wrapped in AppShell so the shared sidebar appears */}
      <Route path="/quiz" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : !quizStarted || !selectedSubject
            ? <Navigate to="/question-bank" replace />
          : subjectLocked
            ? <LockedSubjectScreen subject={selectedSubject} onChangeSubject={shellProps.onChangeSubject} theme={theme} />
          : <AppShell {...shellProps} focus>
            <div style={{ display: 'flex', flex: '1 1 auto', minHeight: 0, minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0 }}>
              <QuizScreen {...commonProps} {...quizState}
              onAskTitan={(topic, ctx) => { setTitanRequest({ topic, ctx, at: Date.now() }); setTitanOpen(true) }}
              freeQuota={selectedAccess === 'free' && freeQuota ? { ...freeQuota, onAnswered: onFreeQuestionAnswered, onUpgrade: (ctx) => openUpgrade(ctx) } : null}
              profile={profile} setProfile={setProfile} subjectTile={selectedSubject}
              questions={quizQuestions} struggleMap={struggleMap} setStruggleMap={setStruggleMap}
              onHome={() => navigate('/question-bank')}
              onOpenLearn={(topic, ctx) => {
                if (topic) setLearnTopic(topic)
                if (ctx) setQuestionContext(ctx)
                setLearnPhase('setup')
                setLearnMessages([])
                navigate('/learn')
              }}
              consolidation={consolidation}
              onEndConsolidation={endConsolidation}
              activeAssignment={activeAssignment}
              onAssignmentComplete={() => {
                setActiveAssignment(null)
                setAssignmentsVersion(v => v + 1)
              }}
              onAssignmentProgress={(next) => {
                setActiveAssignment(a => (a ? { ...a, ...next } : a))
              }}
              onBankQuestionsAdded={(newQs) => {
                if (!Array.isArray(newQs) || newQs.length === 0) return
                updateQuestions(prev => {
                  const existingIds = new Set(prev.map(q => q.id))
                  const existingTexts = new Set(prev.map(q => (q.question || '').trim().toLowerCase()))
                  const fresh = newQs.filter(q =>
                    !existingIds.has(q.id) &&
                    !existingTexts.has((q.question || '').trim().toLowerCase())
                  )
                  return fresh.length ? [...prev, ...fresh] : prev
                })
              }}
              onAnswersRevealed={(reveals) => {
                // The server sends a question's answer and solution once it's answered.
                if (!reveals || !Object.keys(reveals).length) return
                updateQuestions(prev => prev.map(q => (reveals[q.id] ? { ...q, ...reveals[q.id] } : q)))
              }}
              onGoToStudyPlan={() => navigate('/my-progress')} />
            </div>
            {/* Ask Titan from a question: a resizable pane beside it, like in a lesson. */}
            {titanRequest && (
              <TitanDock open={titanOpen} request={titanRequest} onClose={() => setTitanOpen(false)}
                onOpenChat={(chat) => {
                  // Open Chat: the pane's conversation carries on as the full chat in Titan AI. The quiz is
                  // kept to come back to (keepQuiz lets the quiz's leave check through without asking).
                  setTitanOpen(false)
                  setLearnRequest({ type: 'carry', ...chat, at: Date.now() })
                  navigate('/learn', { state: { keepQuiz: true } })
                }}
                profile={profile} struggleMap={struggleMap} questions={questions} subject={selectedSubject} theme={theme}
                interests={learnInterests} setInterests={setLearnInterests}
                onUpgrade={selectedAccess === 'free' ? openUpgrade : null} />
            )}
            </div>
            </AppShell>
      } />

      {/* GAMSAT review — admins and GAMSAT reviewers. */}
      <Route path="/review" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : <ReviewerRoute profile={profile}>
              <AppShell {...shellProps}>
                <ReviewScreen profile={profile} theme={theme} />
              </AppShell>
            </ReviewerRoute>
      } />

      {/* Admin — is_admin only. Wrapped in AppShell like the Tutor and Student portals. */}
      <Route path="/admin/*" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          : <AdminRoute profile={profile}>
              <AppShell {...shellProps}>
                <AdminScreen profile={profile} theme={theme} />
              </AppShell>
            </AdminRoute>
      } />

      {/* Tutor — is_tutor only. Wrapped in AppShell so the redesigned sidebar (incl. active Tutor Dashboard state) is present here too. */}
      <Route path="/tutor/*" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : !profile.onboarding_completed
            ? <Navigate to={onboardingDest} replace />
          :               <TutorRoute profile={profile}>
              <AppShell {...shellProps}>
                <TutorPlanGate theme={theme}>
                  <TutorScreen profile={profile} theme={theme} subject={selectedSubject} />
                </TutorPlanGate>
              </AppShell>
            </TutorRoute>
      } />

      {/* Session room — full-page video call, accessible to tutors and students */}
      <Route path="/session/:sessionId" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : <SessionRoom profile={profile} />
      } />

      {/* Permanent recurring room — same URL every week */}
      <Route path="/room/:roomName" element={
        !(user && profile)
          ? <Navigate to="/home" replace />
          : <RecurringRoomPage profile={profile} />
      } />

      {/* Single shell route — AppShellScreens stays mounted across ALL tab switches */}
      <Route path="/*" element={
        !(user && profile) ? <Navigate to="/home" replace /> :
        !profile.onboarding_completed ? <Navigate to={onboardingDest} replace /> :
        !selectedSubject ? <Navigate to="/subject-picker" replace /> :
        subjectLocked ? <LockedSubjectScreen subject={selectedSubject} onChangeSubject={shellProps.onChangeSubject} theme={theme} /> :
        // The portal (lessons, messages to their tutor) stays open meanwhile.
        diagnosticDue && !PORTAL_PATHS.includes(location.pathname)
          ? <DiagnosticDueScreen subject={selectedSubject} diagnostic={diagnosticDue} onChangeSubject={shellProps.onChangeSubject} theme={theme} /> :
        <AppShellScreens {...shellProps} {...learnState}
          onUpgrade={selectedAccess === 'free' ? openUpgrade : null}
          profile={profile} questions={questions} struggleMap={struggleMap}
          setStruggleMap={setStruggleMap} subject={selectedSubject}
          assignmentsVersion={assignmentsVersion}
          lastSessionAt={lastSessionAt}
          onReplayFeatureTour={handleReplayFeatureTour}
          onOpenLearn={(nextTopic) => {
            if (nextTopic) setLearnTopic(nextTopic)
            setLearnPhase('setup')
            navigate('/learn')
          }}
          onStartSession={async (opts) => {
            const nextMode = opts?.mode || 'new'
            const nextSubtopics = Array.isArray(opts?.subtopics) ? opts.subtopics : []
            setActiveAssignment(opts?.assignment ?? null)

            // If the session is for a subject (an assignment's, or a finished
            // assignment being reviewed), switch to it and load its question bank
            let activeQuestions = questions
            let activeSubject = selectedSubject
            const sessionSubject = opts?.assignment?.subject || opts?.subject
            if (sessionSubject) {
              const tiles = await fetchLiveCurricula().then(cs => cs.map(curriculumToSubjectTile)).catch(() => [])
              const matchingSubject = findTileForSubjectString(tiles, sessionSubject)
              if (matchingSubject && matchingSubject.id !== selectedSubject?.id) {
                setSelectedSubject(matchingSubject)
                localStorage.setItem('gf-subject', JSON.stringify(matchingSubject))
                const qs = await loadQuestions(matchingSubject)
                storeBank(matchingSubject.id, qs)
                activeQuestions = qs
                activeSubject = matchingSubject
              }
            }

            // Assignment entries may be topic names OR subtopic names. Expand topic
            // names to their matching subtopics; keep direct subtopic matches as-is.
            let expandedSubtopics = nextSubtopics
            if ((opts?.assignment || opts?.expandTopics) && nextSubtopics.length > 0) {
              const { normFn } = getTopicConfigForSubject(activeSubject)
              const allSubtopicsLower = new Map()
              activeQuestions.forEach(q => {
                if (q.subtopic) allSubtopicsLower.set(q.subtopic.toLowerCase(), q.subtopic)
              })
              const wantedTopicsLower = new Set()
              const directSubtopics = new Set()
              nextSubtopics.forEach(entry => {
                const lower = entry.toLowerCase()
                if (allSubtopicsLower.has(lower)) {
                  directSubtopics.add(allSubtopicsLower.get(lower))
                } else {
                  wantedTopicsLower.add((normFn?.(entry) || entry).toLowerCase())
                }
              })
              const expanded = new Set(directSubtopics)
              activeQuestions.forEach(q => {
                const tNorm = (normFn?.(q.topic) || q.topic || '').toLowerCase()
                if (wantedTopicsLower.has(tNorm) && q.subtopic) expanded.add(q.subtopic)
              })
              if (expanded.size > 0) expandedSubtopics = Array.from(expanded)
            }

            setQuizMode(nextMode)
            setQuizReviewIds(nextMode === 'review' && Array.isArray(opts?.reviewIds) ? opts.reviewIds : [])
            setQuizSkipDue(false)
            setQuizSubtopics(expandedSubtopics)
            setQuizExamMode(!!opts?.examMode)
            setQuizTimerSeconds(opts?.examMode && opts?.timerSeconds > 0 ? opts.timerSeconds : 0)
            setQuizQuestionLimit(opts?.examMode && opts?.questionLimit > 0 ? opts.questionLimit : 0)
            // Assignments and reviews keep every question they were set.
            setQuizFormat(opts?.assignment || nextMode === 'review' ? 'mixed' : (opts?.format || 'mixed'))
            setQuizQ(null)
            setQuizSelected(null)
            setQuizShowAns(false)
            setQuizCorrect(null)
            setQuizEarnedXP(0)
            setQuizStreak(0)
            setQuizSessionXP(0)
            setQuizResults([])
            setQuizAnswered([])
            setQuizQNumber(1)
            setQuizAiTip('')
            setQuizLoadingTip(false)
            setQuizRemediationMode(false)
            setQuizRemediationStreak(0)
            setQuizRemediationTarget(3)
            setQuizRemediationQueue([])
            setQuizRemediationStatus('idle')
            setQuizRemediationSource('prebuilt')
            setQuizRemediationConcept(null)
            setQuizRemediationParentId(null)
            setQuizRemediationOriginalQ(null)
            setQuizRemediationUsedIds([])
            setQuizRemediationWrongCount(0)
            setConsolidation(null)
            setQuizFinished(false)
            setQuizSessionTip('')
            setQuizSessionTipLoading(false)
            setQuizStarted(true)
            navigate('/quiz')
          }} quizSubtopics={quizSubtopics} setQuizSubtopics={setQuizSubtopics} />
      } />
    </Routes>
    </Suspense>
    </ErrorBoundary>
    {/* In-app confirm and alert dialogs (lib/dialog.js), instead of the browser's own. */}
    <DialogHost theme={theme} />
    {upgradeCtx && selectedSubject && (
      <UpgradeSheet subject={selectedSubject} curriculumId={upgradeCurriculumId} ctx={upgradeCtx}
        onClose={() => setUpgradeCtx(null)} onUpgraded={onUpgraded} />
    )}
    {showThemeCard && (
      <ThemeCard palette={palette} onChoose={choosePalette} onClose={closeThemeCard}
        level={getLevel(profile.xp, rankAccuracy(profile))} staff={!!(profile.is_admin || profile.is_tutor)} />
    )}
    </>
  )
}

const router = createBrowserRouter([{ path: '*', element: <AppInner /> }])

export default function App() {
  useEffect(() => { initObservability() }, [])
  return (
    <ErrorBoundary label="app">
      <RouterProvider router={router} />
      <Toaster
        position="top-center"
        theme="dark"
        toastOptions={{ style: { fontFamily: "'Plus Jakarta Sans', sans-serif" } }}
      />
    </ErrorBoundary>
  )
}
