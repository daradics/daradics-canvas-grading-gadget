import { useState, useEffect, useMemo, useRef } from 'react'
import { useApp } from '../components/AppContext'

const TABS = [
  { id: 'pace', label: 'Pace Distribution' },
  { id: 'heatmap', label: 'Module Heatmap' },
  { id: 'velocity', label: 'Submission Velocity' },
  { id: 'quality', label: 'Submission Quality' },
  { id: 'wordtree', label: 'Word Tree' },
  { id: 'atrisk', label: 'Student Attention' },
  { id: 'messages', label: 'Message Effectiveness' },
  { id: 'terms', label: 'Term Comparison' },
  { id: 'export', label: 'Export' },
]

// Module-level caches — survive tab switches, cleared on full page reload
const syncedCourseIds = new Set()
const dataCache = {}

function cacheKey(tab, courseId) {
  return `${tab}:${courseId ?? 'all'}`
}

async function ensureSynced(courseId, syncCourseFn) {
  if (syncedCourseIds.has(courseId)) return true
  try {
    const res = await fetch(`/api/courses/${courseId}/completion-matrix`)
    if (res.ok) {
      const data = await res.json()
      if (data.students && data.students.length > 0) {
        syncedCourseIds.add(courseId)
        return true
      }
    }
    await syncCourseFn(courseId)
    syncedCourseIds.add(courseId)
    return true
  } catch {
    return false
  }
}

export default function Reports() {
  const { courses, syncCourse, addToast } = useApp()
  const [activeTab, setActiveTab] = useState('pace')

  return (
    <div>
      <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-4">Reports & Analytics</h2>
      <div className="flex flex-wrap gap-x-0.5 gap-y-1 border-b border-gray-200 dark:border-gray-700 mb-6">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 text-xs sm:text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
              activeTab === tab.id
                ? 'border-primary text-primary'
                : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'pace' && <PaceDistribution courses={courses} syncCourse={syncCourse} />}
      {activeTab === 'heatmap' && <ModuleHeatmap courses={courses} syncCourse={syncCourse} />}
      {activeTab === 'velocity' && <SubmissionVelocity courses={courses} syncCourse={syncCourse} />}
      {activeTab === 'quality' && <SubmissionQuality courses={courses} syncCourse={syncCourse} />}
      {activeTab === 'wordtree' && <WordTree courses={courses} syncCourse={syncCourse} />}
      {activeTab === 'atrisk' && <AtRiskStudents courses={courses} syncCourse={syncCourse} />}
      {activeTab === 'messages' && <MessageEffectiveness courses={courses} syncCourse={syncCourse} />}
      {activeTab === 'terms' && <TermComparison courses={courses} syncCourse={syncCourse} />}
      {activeTab === 'export' && <GradeExport courses={courses} syncCourse={syncCourse} />}
    </div>
  )
}

// --- Shared UI ---

function Bar({ value, max, color = 'bg-primary', height = 'h-5' }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0
  return (
    <div className={`w-full bg-gray-100 dark:bg-gray-700 rounded-full ${height} overflow-hidden`}>
      <div className={`${color} ${height} rounded-full transition-all`} style={{ width: `${pct}%` }} />
    </div>
  )
}

function StatCard({ label, value, sub, color = 'text-gray-900 dark:text-gray-100' }) {
  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 px-4 py-3">
      <div className={`text-2xl font-bold ${color}`}>{value}</div>
      <div className="text-sm text-gray-500 dark:text-gray-400">{label}</div>
      {sub && <div className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{sub}</div>}
    </div>
  )
}

function CourseSelect({ courses, value, onChange, allLabel = 'All Courses' }) {
  return (
    <select
      value={value || ''}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      className="border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
    >
      {allLabel && <option value="">{allLabel}</option>}
      {courses.map((c) => (
        <option key={c.id} value={c.id}>{c.course_code || c.name}</option>
      ))}
    </select>
  )
}

function EmptyState({ message }) {
  return <div className="text-gray-400 dark:text-gray-500 text-sm text-center mt-12">{message}</div>
}

function SyncingBanner() {
  return (
    <div className="flex items-center gap-2 text-primary text-sm mb-4 bg-blue-50 dark:bg-blue-900/30 rounded-lg px-4 py-3">
      <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
      Syncing live data from Canvas...
    </div>
  )
}

/**
 * Hook for analytics tabs. Handles optional single-course sync + fetch with caching.
 * Aggregate views (courseId=null) just fetch directly — no mass Canvas sync.
 * Single-course views sync that one course if needed.
 */
function useAnalytics(tabId, url, { courseId, syncCourse }) {
  const key = cacheKey(tabId, courseId)
  const [data, setData] = useState(() => dataCache[key] ?? null)
  const [loading, setLoading] = useState(!dataCache[key])
  const [syncing, setSyncing] = useState(false)

  const syncRef = useRef(syncCourse)
  syncRef.current = syncCourse

  const loadedRef = useRef(new Set())

  useEffect(() => {
    if (!url) { setLoading(false); return }
    if (dataCache[key] && loadedRef.current.has(key)) { setData(dataCache[key]); setLoading(false); return }

    let cancelled = false

    async function run() {
      setLoading(true)

      // Only sync a specific course, never all courses
      if (courseId && !syncedCourseIds.has(courseId)) {
        setSyncing(true)
        await ensureSynced(courseId, syncRef.current)
        if (cancelled) return
        setSyncing(false)
      }

      try {
        const res = await fetch(url)
        if (cancelled) return
        const json = await res.json()
        dataCache[key] = json
        loadedRef.current.add(key)
        setData(json)
      } catch {
        if (!cancelled) setData(null)
      }
      if (!cancelled) setLoading(false)
    }

    run()
    return () => { cancelled = true }
  }, [url, key]) // only re-run when the URL or cache key changes

  return { data, loading, syncing }
}

// ============================================================
// 1. PACE DISTRIBUTION
// ============================================================
function PaceDistribution({ courses, syncCourse }) {
  const [courseId, setCourseId] = useState(null)
  const url = `/api/analytics/pace-distribution${courseId ? `?course_id=${courseId}` : ''}`

  const { data, loading, syncing } = useAnalytics('pace', url, { courseId, syncCourse })

  if (courses.length === 0) return <EmptyState message="No courses synced yet." />
  if (syncing) return <><CourseSelect courses={courses} value={courseId} onChange={setCourseId} /><SyncingBanner /></>
  if (loading) return <div className="text-gray-500 dark:text-gray-400 text-sm">Loading...</div>
  if (!data) return <EmptyState message="Could not load pace data." />

  const { aggregate: agg, courses: coursesData } = data

  return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={courses} value={courseId} onChange={setCourseId} />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatCard label="Total Students" value={agg.total} />
        <StatCard label="On Track" value={agg.on_track} color="text-green-600" sub={agg.total ? `${Math.round(agg.on_track / agg.total * 100)}%` : ''} />
        <StatCard label="Behind" value={agg.behind} color="text-amber-600" sub={agg.total ? `${Math.round(agg.behind / agg.total * 100)}%` : ''} />
        <StatCard label="Failing" value={agg.failing} color="text-red-600" sub={agg.total ? `${Math.round(agg.failing / agg.total * 100)}%` : ''} />
      </div>

      {coursesData.length > 1 && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 p-5">
          <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-4">Per-Course Breakdown</h3>
          <div className="space-y-3">
            {coursesData.map((c) => (
              <div key={c.course_id}>
                <div className="flex items-center justify-between text-sm mb-1">
                  <span className="font-medium text-gray-700 dark:text-gray-300">{c.course_code || c.course_name}</span>
                  <span className="text-gray-400 dark:text-gray-500">{c.total} students</span>
                </div>
                <div className="flex h-5 rounded-full overflow-hidden bg-gray-100 dark:bg-gray-700">
                  {c.total > 0 && (
                    <>
                      <div className="bg-green-500 h-full" style={{ width: `${(c.on_track / c.total * 100)}%` }} />
                      <div className="bg-amber-400 h-full" style={{ width: `${(c.behind / c.total * 100)}%` }} />
                      <div className="bg-red-400 h-full" style={{ width: `${(c.failing / c.total * 100)}%` }} />
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="flex gap-4 mt-3 text-xs text-gray-500 dark:text-gray-400">
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green-500" /> On Track</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-400" /> Behind</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-red-400" /> Failing</span>
          </div>
        </div>
      )}

      {coursesData.length === 1 && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 p-5">
          <div className="flex h-8 rounded-full overflow-hidden bg-gray-100 dark:bg-gray-700 mb-2">
            {agg.total > 0 && (
              <>
                <div className="bg-green-500 h-full flex items-center justify-center text-white text-xs font-medium" style={{ width: `${(agg.on_track / agg.total * 100)}%` }}>
                  {agg.on_track > 0 && agg.on_track}
                </div>
                <div className="bg-amber-400 h-full flex items-center justify-center text-white text-xs font-medium" style={{ width: `${(agg.behind / agg.total * 100)}%` }}>
                  {agg.behind > 0 && agg.behind}
                </div>
                <div className="bg-red-400 h-full flex items-center justify-center text-white text-xs font-medium" style={{ width: `${(agg.failing / agg.total * 100)}%` }}>
                  {agg.failing > 0 && agg.failing}
                </div>
              </>
            )}
          </div>
          <div className="flex gap-4 text-xs text-gray-500 dark:text-gray-400">
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green-500" /> On Track ({agg.on_track})</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-400" /> Behind ({agg.behind})</span>
            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-red-400" /> Failing ({agg.failing})</span>
          </div>
        </div>
      )}
    </div>
  )
}

// ============================================================
// 2. MODULE COMPLETION HEATMAP
// ============================================================
function ModuleHeatmap({ courses, syncCourse }) {
  const eligible = courses.filter((c) => c.course_type === '188')
  const [courseId, setCourseId] = useState(() => eligible.length > 0 ? eligible[0].id : null)
  const [expanded, setExpanded] = useState(null)

  useEffect(() => {
    if (eligible.length > 0 && !courseId) setCourseId(eligible[0].id)
  }, [eligible.length])

  const url = courseId ? `/api/analytics/module-heatmap/${courseId}` : null
  const { data, loading, syncing } = useAnalytics('heatmap', url, { courseId, syncCourse })

  if (eligible.length === 0) return <EmptyState message="No 188 courses synced. Module heatmap requires module-based courses." />
  if (syncing) return <SyncingBanner />
  if (loading) return <div className="text-gray-500 dark:text-gray-400 text-sm">Loading...</div>
  if (!data || !data.modules?.length) return <EmptyState message="No module data available for this course." />

  const rateColor = (rate) => {
    if (rate >= 75) return 'bg-green-500'
    if (rate >= 50) return 'bg-green-400'
    if (rate >= 25) return 'bg-amber-400'
    return 'bg-red-400'
  }

  return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={eligible} value={courseId} onChange={setCourseId} allLabel={null} />
        <span className="text-sm text-gray-400 dark:text-gray-500">{data.total_students} students</span>
      </div>

      <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 p-5">
        <div className="space-y-2">
          {data.modules.map((mod) => (
            <div key={mod.module_number}>
              <button
                onClick={() => setExpanded(expanded === mod.module_number ? null : mod.module_number)}
                className="w-full flex items-center gap-3 py-1 group"
              >
                <span className="text-sm font-medium text-gray-700 dark:text-gray-300 w-24 text-left">Module {mod.module_number}</span>
                <div className="flex-1">
                  <Bar value={mod.completed} max={data.total_students} color={rateColor(mod.rate)} />
                </div>
                <span className="text-sm text-gray-500 dark:text-gray-400 w-20 text-right">
                  {mod.completed}/{data.total_students} <span className="text-xs">({mod.rate}%)</span>
                </span>
                <svg className={`w-4 h-4 text-gray-400 dark:text-gray-500 transition-transform ${expanded === mod.module_number ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              {expanded === mod.module_number && (
                <div className="ml-28 mt-1 mb-3 space-y-1.5">
                  {mod.assignments.map((a) => (
                    <div key={a.assignment_id} className="flex items-center gap-2">
                      <span className="text-xs text-gray-500 dark:text-gray-400 w-40 truncate" title={a.name}>
                        {a.assignment_type || a.name}
                      </span>
                      <div className="flex-1 max-w-xs">
                        <Bar value={a.completed} max={data.total_students} color={rateColor(a.rate)} height="h-3" />
                      </div>
                      <span className="text-xs text-gray-400 dark:text-gray-500 w-12 text-right">{a.rate}%</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="flex gap-3 mt-4 text-xs text-gray-500 dark:text-gray-400 border-t dark:border-gray-700 pt-3">
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green-500" /> 75%+</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green-400" /> 50-74%</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-400" /> 25-49%</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-red-400" /> &lt;25%</span>
        </div>
      </div>
    </div>
  )
}

// ============================================================
// 3. SUBMISSION VELOCITY
// ============================================================
function SubmissionVelocity({ courses, syncCourse }) {
  const [courseId, setCourseId] = useState(() => courses.length > 0 ? courses[0].id : null)

  useEffect(() => {
    if (courses.length > 0 && !courseId) setCourseId(courses[0].id)
  }, [courses.length])

  const url = courseId ? `/api/analytics/submission-velocity/${courseId}` : null
  const { data, loading, syncing } = useAnalytics('velocity', url, { courseId, syncCourse })

  if (courses.length === 0) return <EmptyState message="No courses synced." />
  if (syncing) return <SyncingBanner />
  if (loading) return <div className="text-gray-500 dark:text-gray-400 text-sm">Loading...</div>
  if (!data || !data.weeks?.length) return <EmptyState message="No submission data available." />

  const maxSubs = Math.max(...data.weeks.map((w) => w.submissions), 1)

  return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={courses} value={courseId} onChange={setCourseId} allLabel={null} />
        <span className="text-sm text-gray-400 dark:text-gray-500">{data.total_submissions} total submissions</span>
      </div>

      <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 p-5">
        <div className="flex items-end gap-1 h-48">
          {data.weeks.map((w) => {
            const heightPct = maxSubs > 0 ? (w.submissions / maxSubs) * 100 : 0
            const isZero = w.submissions === 0
            return (
              <div key={w.week} className="flex-1 flex flex-col items-center justify-end h-full group relative">
                <div className="absolute -top-8 bg-gray-800 dark:bg-gray-600 text-white text-xs px-2 py-1 rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none z-10">
                  Week {w.week}: {w.submissions} submissions
                </div>
                <div
                  className={`w-full rounded-t transition-all ${isZero ? 'bg-gray-200 dark:bg-gray-600' : 'bg-primary hover:bg-primary/80'}`}
                  style={{ height: `${Math.max(heightPct, isZero ? 2 : 4)}%` }}
                />
              </div>
            )
          })}
        </div>

        <div className="flex gap-1 mt-1">
          {data.weeks.map((w) => (
            <div key={w.week} className="flex-1 text-center text-xs text-gray-400 dark:text-gray-500">{w.week}</div>
          ))}
        </div>
        <div className="text-center text-xs text-gray-400 dark:text-gray-500 mt-1">Week of Term</div>

        <div className="grid grid-cols-3 gap-3 mt-5 border-t dark:border-gray-700 pt-4">
          <div className="text-center">
            <div className="text-lg font-bold text-gray-700 dark:text-gray-300">{data.total_submissions}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">Total Submissions</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold text-gray-700 dark:text-gray-300">
              {data.weeks.length > 0 ? Math.round(data.total_submissions / data.weeks.length) : 0}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400">Avg per Week</div>
          </div>
          <div className="text-center">
            <div className="text-lg font-bold text-gray-700 dark:text-gray-300">
              {data.weeks.reduce((best, w) => w.submissions > best.submissions ? w : best, { submissions: 0, week: 0 }).week || '—'}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400">Peak Week</div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ============================================================
// 4. MESSAGE EFFECTIVENESS
// ============================================================
function MessageEffectiveness({ courses, syncCourse }) {
  const [courseId, setCourseId] = useState(() => courses.length > 0 ? courses[0].id : null)

  useEffect(() => {
    if (courses.length > 0 && !courseId) setCourseId(courses[0].id)
  }, [courses.length])

  const url = courseId ? `/api/analytics/message-effectiveness/${courseId}` : null
  const { data, loading, syncing } = useAnalytics('messages', url, { courseId, syncCourse })

  if (courses.length === 0) return <EmptyState message="No courses synced." />
  if (syncing) return <SyncingBanner />
  if (loading) return <div className="text-gray-500 dark:text-gray-400 text-sm">Loading...</div>
  if (!data) return <EmptyState message="Could not load message data." />

  if (data.total_messages === 0) return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={courses} value={courseId} onChange={setCourseId} allLabel={null} />
      </div>
      <EmptyState message="No messages sent for this course yet. Send messages from the Messages page to see effectiveness data." />
    </div>
  )

  const { summary, students } = data

  return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={courses} value={courseId} onChange={setCourseId} allLabel={null} />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatCard label="Messages Sent" value={data.total_messages} />
        <StatCard label="Students Messaged" value={summary.students_messaged} />
        <StatCard label="Responded (7d)" value={`${summary.responded_pct}%`} color="text-green-600" sub="submitted within 7 days" />
        <StatCard label="Avg Submissions" value={`${summary.avg_before} → ${summary.avg_after}`} color={summary.avg_after > summary.avg_before ? 'text-green-600' : 'text-gray-600 dark:text-gray-400'} sub="7d before → 7d after" />
      </div>

      <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 overflow-hidden">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-900">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Student</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Messages</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Before (7d)</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">After (7d)</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Change</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
            {students.map((s) => (
              <tr key={s.canvas_user_id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">{s.student_name}</td>
                <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{s.message_count}</td>
                <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{s.subs_7d_before}</td>
                <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{s.subs_7d_after}</td>
                <td className="px-4 py-3">
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                    s.delta > 0 ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300' : s.delta < 0 ? 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400'
                  }`}>
                    {s.delta > 0 ? '+' : ''}{s.delta}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ============================================================
// 5. SUBMISSION QUALITY
// ============================================================
function SubmissionQuality({ courses, syncCourse }) {
  const [courseId, setCourseId] = useState(() => courses.length > 0 ? courses[0].id : null)

  useEffect(() => {
    if (courses.length > 0 && !courseId) setCourseId(courses[0].id)
  }, [courses.length])

  const url = courseId ? `/api/analytics/submission-quality/${courseId}` : null
  const { data, loading, syncing } = useAnalytics('quality', url, { courseId, syncCourse })

  if (courses.length === 0) return <EmptyState message="No courses synced." />
  if (syncing) return <><CourseSelect courses={courses} value={courseId} onChange={setCourseId} allLabel={null} /><SyncingBanner /></>
  if (loading) return <div className="text-gray-500 dark:text-gray-400 text-sm">Loading...</div>
  if (!data || !data.total_analyzed) return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={courses} value={courseId} onChange={setCourseId} allLabel={null} />
      </div>
      <EmptyState message="No submission text to analyze. Submissions need body text (not just file uploads)." />
    </div>
  )

  const { summary, assignments: assts, students } = data
  const buckets = summary.word_count_buckets

  const rateLabel = (v) => {
    if (v >= 0.6) return { text: 'Strong', color: 'text-green-600' }
    if (v >= 0.35) return { text: 'Moderate', color: 'text-amber-600' }
    return { text: 'Low', color: 'text-red-600' }
  }

  return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={courses} value={courseId} onChange={setCourseId} allLabel={null} />
        <span className="text-sm text-gray-400 dark:text-gray-500">{data.total_analyzed} submissions analyzed</span>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatCard label="Avg Word Count" value={summary.word_count.avg} sub={`${summary.word_count.min}–${summary.word_count.max} range`} />
        <StatCard label="Avg Coverage" value={`${Math.round(summary.topic_coverage.avg * 100)}%`} color={rateLabel(summary.topic_coverage.avg).color} sub="topic keyword match" />
        <StatCard label="Personal Voice" value={rateLabel(summary.first_person_rate.avg * 25).text} color={rateLabel(summary.first_person_rate.avg * 25).color} sub={`${(summary.first_person_rate.avg * 100).toFixed(1)}% first-person`} />
        <StatCard label="Vocab Richness" value={`${Math.round(summary.vocab_richness.avg * 100)}%`} color={rateLabel(summary.vocab_richness.avg).color} sub="unique word ratio" />
      </div>

      {/* Word count distribution */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 p-5 mb-6">
        <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-4">Word Count Distribution</h3>
        <div className="flex items-end gap-2 h-32">
          {Object.entries(buckets).map(([label, count]) => {
            const maxCount = Math.max(...Object.values(buckets), 1)
            const heightPct = (count / maxCount) * 100
            return (
              <div key={label} className="flex-1 flex flex-col items-center justify-end h-full">
                <div className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{count}</div>
                <div
                  className="w-full rounded-t bg-primary/80 hover:bg-primary transition-colors"
                  style={{ height: `${Math.max(heightPct, 4)}%` }}
                />
                <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">{label}</div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Per-assignment breakdown */}
      {assts.length > 0 && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 overflow-hidden mb-6">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Assignment</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Analyzed</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Avg Words</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Coverage</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Voice</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Vocab</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {assts.map((a) => (
                <tr key={a.assignment_id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                  <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">
                    {a.module_number ? `M${a.module_number}: ` : ''}{a.name}
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 text-right">{a.submissions_analyzed}</td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 text-right">{a.word_count.avg}</td>
                  <td className="px-4 py-3 text-sm text-right">
                    <span className={rateLabel(a.topic_coverage.avg).color}>{a.topic_coverage.count > 0 ? `${Math.round(a.topic_coverage.avg * 100)}%` : '—'}</span>
                  </td>
                  <td className="px-4 py-3 text-sm text-right">
                    <span className={rateLabel(a.first_person_rate.avg * 25).color}>{(a.first_person_rate.avg * 100).toFixed(1)}%</span>
                  </td>
                  <td className="px-4 py-3 text-sm text-right">
                    <span className={rateLabel(a.vocab_richness.avg).color}>{Math.round(a.vocab_richness.avg * 100)}%</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Per-student table */}
      {students.length > 0 && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700">
            <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Student Averages</h3>
          </div>
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Student</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Subs</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Avg Words</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Coverage</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Voice</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Vocab</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {students.map((s) => (
                <tr key={s.student_id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                  <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">{s.name}</td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 text-right">{s.submissions_analyzed}</td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 text-right">{s.avg_word_count}</td>
                  <td className="px-4 py-3 text-sm text-right">
                    <span className={rateLabel(s.avg_coverage ?? 0).color}>{s.avg_coverage != null ? `${Math.round(s.avg_coverage * 100)}%` : '—'}</span>
                  </td>
                  <td className="px-4 py-3 text-sm text-right">
                    <span className={rateLabel(s.avg_first_person * 25).color}>{(s.avg_first_person * 100).toFixed(1)}%</span>
                  </td>
                  <td className="px-4 py-3 text-sm text-right">
                    <span className={rateLabel(s.avg_vocab_richness).color}>{Math.round(s.avg_vocab_richness * 100)}%</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ============================================================
// 6. WORD TREE
// ============================================================

// Canvas text measurement
const _wtxCanvas = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
function _wtxMeasure(text, size, bold) {
  if (!_wtxCanvas) return text.length * size * 0.55
  _wtxCanvas.font = `${bold ? '700 ' : '400 '}${size}px Inter, -apple-system, sans-serif`
  return _wtxCanvas.measureText(text).width
}

function WordTree({ courses, syncCourse }) {
  const { terms, selectedTermId } = useApp()

  // Group courses by course_code — one dropdown entry per unique code
  const courseGroups = useMemo(() => {
    const groups = new Map()
    for (const c of courses) {
      const code = c.course_code || c.name
      if (!groups.has(code)) groups.set(code, { code, ids: [], label: code })
      groups.get(code).ids.push(c.id)
    }
    return [...groups.values()]
  }, [courses])

  const [selectedCode, setSelectedCode] = useState('') // '' = all courses
  const [assignmentId, setAssignmentId] = useState(null)
  const [studentId, setStudentId] = useState(null)
  const [rootWord, setRootWord] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [direction, setDirection] = useState('suffix')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [hovered, setHovered] = useState(null) // element id string
  const [pinned, _setPinned] = useState(null)   // element id string — click to stick
  const [sourceLimit, setSourceLimit] = useState(20)
  const setPinned = (id) => { _setPinned(id); setSourceLimit(20) }
  const [showModal, setShowModal] = useState(false)
  const [showRoots, setShowRoots] = useState(false)
  const [savedQueries, setSavedQueries] = useState(() => {
    try { return JSON.parse(localStorage.getItem('gw_wordtree_queries') || '[]') } catch { return [] }
  })
  const [saveName, setSaveName] = useState('')

  // Resolve selected code to course IDs
  const activeCourseIds = useMemo(() => {
    if (!selectedCode) return courses.map(c => c.id)
    const group = courseGroups.find(g => g.code === selectedCode)
    return group ? group.ids : courses.map(c => c.id)
  }, [selectedCode, courseGroups, courses])

  useEffect(() => { setAssignmentId(null); setStudentId(null); setRootWord(''); setSearchInput(''); setPinned(null) }, [selectedCode])

  const persistQueries = (queries) => { setSavedQueries(queries); localStorage.setItem('gw_wordtree_queries', JSON.stringify(queries)) }

  const handleSaveQuery = () => {
    if (!saveName.trim() || !rootWord) return
    const query = {
      id: Date.now(),
      name: saveName.trim(),
      selectedCode, assignmentId, studentId, rootWord, direction, caseSensitive,
      courseName: selectedCode || 'All Courses',
      termName: terms.find(t => t.id === selectedTermId)?.name || 'All Terms',
      savedAt: new Date().toISOString(),
    }
    persistQueries([query, ...savedQueries])
    setSaveName('')
  }

  const handleLoadQuery = (q) => {
    // Support legacy saved queries with courseId
    if (q.selectedCode !== undefined) {
      setSelectedCode(q.selectedCode)
    } else if (q.courseId) {
      const c = courses.find(c => c.id === q.courseId)
      setSelectedCode(c?.course_code || '')
    }
    setAssignmentId(q.assignmentId || null)
    setStudentId(q.studentId || null)
    setRootWord(q.rootWord)
    setSearchInput(q.rootWord)
    setDirection(q.direction || 'suffix')
    setCaseSensitive(q.caseSensitive || false)
    setPinned(null)
    setShowModal(false)
  }

  const handleDeleteQuery = (id) => { persistQueries(savedQueries.filter(q => q.id !== id)) }

  const handleExportCSV = () => {
    if (!data?.sentences?.length || !rootWord) return
    const normalize = caseSensitive ? (s) => s : (s) => s.toLowerCase()
    const rootMatch = caseSensitive ? rootWord : rootWord.toLowerCase()
    const termName = terms.find(t => t.id === selectedTermId)?.name || 'All Terms'
    const courseName = selectedCode || 'All Courses'
    const rows = [['Root', 'Direction', 'Case Sensitive', 'Term', 'Course', 'Sentence', 'Student', 'Assignment']]
    for (const s of data.sentences) {
      if (normalize(s.text).indexOf(rootMatch) === -1) continue
      rows.push([rootWord, direction, caseSensitive ? 'Yes' : 'No', termName, courseName, s.text, s.student_name, s.assignment_name])
    }
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `wordtree_${rootWord}_${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const url = useMemo(() => {
    if (!activeCourseIds.length) return null
    const params = new URLSearchParams()
    params.set('course_ids', activeCourseIds.join(','))
    if (assignmentId) params.set('assignment_id', assignmentId)
    if (studentId) params.set('student_id', studentId)
    return `/api/analytics/word-tree?${params.toString()}`
  }, [activeCourseIds, assignmentId, studentId])
  const { data, loading, syncing } = useAnalytics(`wordtree:${selectedCode}:${assignmentId}:${studentId}`, url, { courseId: activeCourseIds[0], syncCourse })

  useEffect(() => {
    if (data?.suggested_roots?.length > 0 && !rootWord) {
      setRootWord(data.suggested_roots[0])
      setSearchInput(data.suggested_roots[0])
    }
  }, [data?.suggested_roots])

  const handleSearch = (e) => { e.preventDefault(); if (searchInput.trim()) setRootWord(caseSensitive ? searchInput.trim() : searchInput.trim().toLowerCase()) }

  // Build trie and layout
  const tree = useMemo(() => {
    if (!data?.sentences?.length || !rootWord) return null
    const LEAF_FONT = 11
    const LEAF_HEIGHT = 18
    const MAX_LEAVES = 300
    const normalize = caseSensitive ? (s) => s : (s) => s.toLowerCase()
    const rootMatch = caseSensitive ? rootWord : rootWord.toLowerCase()

    // --- 1. Collect matching sentence tails ---
    const tails = [] // { words: string[], tailText: string, source }
    for (const s of data.sentences) {
      const idx = normalize(s.text).indexOf(rootMatch)
      if (idx === -1) continue
      let raw
      if (direction === 'suffix') {
        raw = s.text.slice(idx + rootWord.length).trim()
      } else {
        raw = s.text.slice(0, idx).trim()
      }
      if (!raw) continue
      const words = direction === 'prefix'
        ? raw.split(/\s+/).filter(Boolean).reverse()
        : raw.split(/\s+/).filter(Boolean)
      tails.push({ words, tailText: direction === 'prefix' ? words.join(' ') : raw, source: s })
    }
    if (!tails.length) return null

    // --- 2. Build trie ---
    const mkNode = (word) => ({ word, count: 0, children: new Map(), leafTails: [], allSources: [] })
    const root = mkNode(rootWord)
    root.count = tails.length

    for (const t of tails) {
      let node = root
      node.allSources.push(t.source)
      for (const w of t.words) {
        const key = normalize(w)
        if (!node.children.has(key)) node.children.set(key, mkNode(w))
        const child = node.children.get(key)
        child.count++
        child.allSources.push(t.source)
        node = child
      }
      // Store the full remaining tail text at the deepest node
      node.leafTails.push(t)
    }

    // --- 3. Font size for branching nodes ---
    const maxCount = root.count
    function branchFontSize(count) {
      if (maxCount <= 1) return 16
      // sqrt scale, range 12–42
      return Math.round(12 + Math.sqrt(count / maxCount) * 30)
    }

    // --- 4. Recursive layout ---
    // Returns { elements: [{type,x,y,text,fontSize,bold,source?,id}], edges: [{x1,y1,x2,y2}], height, cy }
    const elements = []
    const edges = []
    let leafId = 0
    let leafCount = 0

    function layout(node, x, yTop) {
      const children = [...node.children.values()].sort((a, b) => b.count - a.count)
      const fs = branchFontSize(node.count)
      const wordW = _wtxMeasure(node.word, fs, false) + 4 // small right pad

      // Collapse single-child chains: "the" -> "Mock" -> "Turtle" => "the Mock Turtle"
      let display = node.word
      let current = node
      let chainSources = [...node.allSources]
      while (current.children.size === 1 && current.leafTails.length === 0) {
        const only = [...current.children.values()][0]
        display += ' ' + only.word
        // Merge sources from collapsed nodes
        for (const s of only.allSources) {
          if (!chainSources.includes(s)) chainSources.push(s)
        }
        current = only
      }
      const displayW = _wtxMeasure(display, fs, false) + 10
      const effectiveChildren = [...current.children.values()].sort((a, b) => b.count - a.count)
      const effectiveLeafTails = current.leafTails

      const childX = x + displayW + 8

      // Base case: leaf node — render each tail sentence as its own line
      if (effectiveChildren.length === 0) {
        const numLeaves = effectiveLeafTails.length
        const blockH = numLeaves * LEAF_HEIGHT
        const cy = yTop + blockH / 2

        // Add the branching word
        elements.push({ type: 'branch', x, y: cy, text: display, fontSize: fs, count: node.count, sources: chainSources, id: `b${elements.length}` })

        // Add each tail as a leaf line
        for (let i = 0; i < numLeaves && leafCount < MAX_LEAVES; i++) {
          const ly = yTop + i * LEAF_HEIGHT + LEAF_HEIGHT / 2
          const tail = effectiveLeafTails[i]
          // Truncate tail text for display
          const maxChars = 100
          const txt = tail.tailText.length > maxChars ? tail.tailText.slice(0, maxChars) + '…' : tail.tailText
          const lid = leafId++
          leafCount++
          // Leaf text starts right after the branch word, with a small connector
          elements.push({ type: 'leaf', x: childX, y: ly, text: txt, fontSize: LEAF_FONT, source: tail.source, id: `l${lid}` })
          // Connector from branch word to leaf
          edges.push({ x1: x + displayW - 2, y1: cy, x2: childX - 2, y2: ly })
        }
        return { height: Math.max(blockH, fs + 4), cy }
      }

      // Recursive case: internal node with multiple children
      let totalH = 0
      const childResults = []
      for (let i = 0; i < effectiveChildren.length; i++) {
        if (leafCount >= MAX_LEAVES) break
        const cr = layout(effectiveChildren[i], childX, yTop + totalH)
        childResults.push(cr)
        totalH += cr.height
      }

      // Also render leaf tails at this node (sentences that end here)
      for (let i = 0; i < effectiveLeafTails.length && leafCount < MAX_LEAVES; i++) {
        const ly = yTop + totalH + i * LEAF_HEIGHT + LEAF_HEIGHT / 2
        const tail = effectiveLeafTails[i]
        const maxChars = 100
        const txt = tail.tailText.length > maxChars ? tail.tailText.slice(0, maxChars) + '…' : tail.tailText
        const lid = leafId++
        leafCount++
        elements.push({ type: 'leaf', x: childX, y: ly, text: txt, fontSize: LEAF_FONT, source: tail.source, id: `l${lid}` })
        // edge added below with other children
        childResults.push({ height: LEAF_HEIGHT, cy: ly })
      }
      if (effectiveLeafTails.length > 0) {
        totalH += effectiveLeafTails.length * LEAF_HEIGHT
      }

      const cy = yTop + totalH / 2

      // This branch word
      elements.push({ type: 'branch', x, y: cy, text: display, fontSize: fs, count: node.count, sources: chainSources, id: `b${elements.length}` })

      // Edges from this node to each child
      for (const cr of childResults) {
        edges.push({ x1: x + displayW - 2, y1: cy, x2: childX - 2, y2: cr.cy })
      }

      return { height: Math.max(totalH, fs + 4), cy }
    }

    const result = layout(root, 16, 16)
    const totalHeight = result.height + 32

    // Compute total width from rightmost element
    let maxRight = 0
    for (const el of elements) {
      const w = _wtxMeasure(el.text, el.fontSize, false)
      maxRight = Math.max(maxRight, el.x + w)
    }

    return { elements, edges, totalHeight, totalWidth: maxRight + 30 }
  }, [data?.sentences, rootWord, direction, caseSensitive])

  if (courses.length === 0) return <EmptyState message="No courses synced." />
  if (syncing) return <SyncingBanner />
  if (loading) return <div className="text-gray-500 dark:text-gray-400 text-sm">Loading...</div>

  const activeId = pinned || hovered
  const activeEl = activeId
    ? tree?.elements?.find(e => e.id === activeId)
    : null

  return (
    <div>
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <select value={selectedCode} onChange={(e) => setSelectedCode(e.target.value)}
          className="border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300">
          <option value="">All Courses</option>
          {courseGroups.map((g) => (
            <option key={g.code} value={g.code}>{g.code}{g.ids.length > 1 ? ` (${g.ids.length} sections)` : ''}</option>
          ))}
        </select>
        {data?.filters?.assignments?.length > 0 && (
          <select value={assignmentId || ''} onChange={(e) => setAssignmentId(e.target.value ? Number(e.target.value) : null)}
            className="border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300">
            <option value="">All Assignments</option>
            {data.filters.assignments.map((a) => (
              <option key={a.id} value={a.id}>{a.module_number ? `M${a.module_number}: ` : ''}{a.name}</option>
            ))}
          </select>
        )}
        {data?.filters?.students?.length > 0 && (
          <select value={studentId || ''} onChange={(e) => setStudentId(e.target.value ? Number(e.target.value) : null)}
            className="border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300">
            <option value="">All Students</option>
            {data.filters.students.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        )}
        <form onSubmit={handleSearch} className="flex items-center gap-1">
          <input type="text" value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Root word..." className="border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm w-40 dark:bg-gray-700 dark:text-gray-300" />
          <button type="submit" className="px-3 py-1.5 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90">Search</button>
        </form>
        <div className="flex items-center border border-gray-300 dark:border-gray-600 rounded-md overflow-hidden">
          <button onClick={() => setDirection('suffix')}
            className={`px-3 py-1.5 text-xs font-medium ${direction === 'suffix' ? 'bg-primary text-white' : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'}`}>
            After →</button>
          <button onClick={() => setDirection('prefix')}
            className={`px-3 py-1.5 text-xs font-medium ${direction === 'prefix' ? 'bg-primary text-white' : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'}`}>
            ← Before</button>
        </div>
        <label className="flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)}
            className="rounded border-gray-300 dark:border-gray-600 text-primary focus:ring-primary" />
          <span className="text-xs text-gray-600 dark:text-gray-400">Aa</span>
        </label>
        {data && <span className="text-xs text-gray-400 dark:text-gray-500">{data.total_sentences} sentences</span>}
        <button onClick={() => setShowModal(true)}
          className="px-3 py-1.5 text-xs font-medium border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700">
          Save / Export
        </button>
      </div>

      {/* Categorized suggested roots — collapsible */}
      {data?.root_categories && Object.keys(data.root_categories).filter(k => k !== '_flat').length > 0 && (
        <div className="mb-4">
          <button onClick={() => setShowRoots(!showRoots)}
            className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase hover:text-gray-700 dark:hover:text-gray-300 mb-1.5">
            <svg className={`w-3 h-3 transition-transform ${showRoots ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
            Try
            <span className="font-normal normal-case">({Object.keys(data.root_categories).filter(k => k !== '_flat').length} categories)</span>
          </button>
          {showRoots && (
            <div className="space-y-1.5 pl-4">
              {Object.entries(data.root_categories)
                .filter(([k, words]) => k !== '_flat' && words.length > 0)
                .map(([category, words]) => (
                  <div key={category} className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-gray-400 dark:text-gray-500 w-36 flex-shrink-0 truncate" title={category}>
                      {category}
                    </span>
                    {words.map((w) => (
                      <button key={w} onClick={() => { setRootWord(w); setSearchInput(w); setShowRoots(false) }}
                        className={`px-2 py-0.5 rounded text-xs transition-colors ${rootWord === w
                          ? 'bg-primary text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-600'}`}>
                        {w}
                      </button>
                    ))}
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Tree */}
      {!tree && rootWord && <EmptyState message={`No occurrences of "${rootWord}" found in submissions.`} />}

      {tree && (
        <div className="flex gap-0">
          <div className="flex-1 bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 overflow-auto" style={{ maxHeight: 700 }}>
            <svg width={tree.totalWidth} height={tree.totalHeight}
              style={{ fontFamily: "'Inter', -apple-system, sans-serif" }}>

              {/* Curved connectors */}
              {tree.edges.map((e, i) => {
                const dx = e.x2 - e.x1
                return (
                  <path key={i}
                    d={`M${e.x1},${e.y1} C${e.x1 + dx * 0.5},${e.y1} ${e.x2 - dx * 0.5},${e.y2} ${e.x2},${e.y2}`}
                    fill="none" className="stroke-gray-300 dark:stroke-gray-500" strokeWidth={1.2} strokeOpacity={0.7} />
                )
              })}

              {/* Branch words (large, scaled) */}
              {tree.elements.filter(e => e.type === 'branch').map((el) => (
                <text key={el.id} x={el.x} y={el.y + el.fontSize * 0.35}
                  fontSize={el.fontSize}
                  className={`cursor-pointer select-none ${
                    pinned === el.id || hovered === el.id
                      ? 'fill-primary dark:fill-indigo-400'
                      : 'fill-gray-800 dark:fill-gray-200'
                  }`}
                  onMouseEnter={() => { if (!pinned) setHovered(el.id) }}
                  onMouseLeave={() => { if (!pinned) setHovered(null) }}
                  onClick={() => setPinned(pinned === el.id ? null : el.id)}
                  onDoubleClick={(evt) => {
                    evt.stopPropagation()
                    const raw = el.text.split(/\s+/)[0].replace(/[^a-zA-Z0-9'-]/g, '')
                    const w = caseSensitive ? raw : raw.toLowerCase()
                    if (w) { setRootWord(w); setSearchInput(w); setPinned(null); setHovered(null) }
                  }}>
                  {el.text}
                </text>
              ))}

              {/* Leaf sentence lines (small, fixed size) */}
              {tree.elements.filter(e => e.type === 'leaf').map((el) => (
                <text key={el.id} x={el.x} y={el.y + el.fontSize * 0.35}
                  fontSize={el.fontSize}
                  className={`select-none cursor-pointer ${
                    pinned === el.id || hovered === el.id
                      ? 'fill-primary dark:fill-indigo-400'
                      : 'fill-gray-500 dark:fill-gray-300'
                  }`}
                  onMouseEnter={() => { if (!pinned) setHovered(el.id) }}
                  onMouseLeave={() => { if (!pinned) setHovered(null) }}
                  onClick={() => setPinned(pinned === el.id ? null : el.id)}
                  onDoubleClick={(evt) => {
                    evt.stopPropagation()
                    const sel = window.getSelection()?.toString().trim()
                    const raw = (sel || el.text.split(/\s+/)[0]).replace(/[^a-zA-Z0-9'-]/g, '')
                    const w = caseSensitive ? raw : raw.toLowerCase()
                    if (w) { setRootWord(w); setSearchInput(w); setPinned(null); setHovered(null) }
                  }}>
                  {el.text}
                </text>
              ))}
            </svg>
          </div>

          {/* Context panel */}
          {activeEl && (
            <div className="w-72 bg-white dark:bg-gray-800 rounded-l-none rounded-r-lg shadow border border-l-0 dark:border-gray-700 p-4 overflow-auto flex-shrink-0" style={{ maxHeight: 700 }}>
              {pinned && (
                <button onClick={() => { setPinned(null); setHovered(null) }}
                  className="float-right text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 text-lg leading-none ml-2"
                  title="Close">&times;</button>
              )}
              {activeEl.type === 'leaf' ? (
                <>
                  <h4 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-3">Source</h4>
                  <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed mb-2">{activeEl.source.text}</p>
                  <p className="text-xs text-gray-400 dark:text-gray-500">
                    {activeEl.source.student_name} — {activeEl.source.assignment_name}
                  </p>
                </>
              ) : (
                <>
                  <h4 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-2">
                    "{activeEl.text}" — {activeEl.sources?.length || 0} occurrences
                  </h4>
                  {/* Drill-into link */}
                  {(() => {
                    const raw = activeEl.text.split(/\s+/)[0].replace(/[^a-zA-Z0-9'-]/g, '')
                    const w = caseSensitive ? raw : raw.toLowerCase()
                    return w && w !== rootWord ? (
                      <button onClick={() => { setRootWord(w); setSearchInput(w); setPinned(null); setHovered(null) }}
                        className="text-xs text-primary hover:underline mb-3 block">
                        Search for "{w}" →
                      </button>
                    ) : null
                  })()}
                  <div className="space-y-3 max-h-[580px] overflow-y-auto">
                    {(activeEl.sources || []).slice(0, sourceLimit).map((src, i) => (
                      <div key={i} className="border-b border-gray-100 dark:border-gray-700 pb-2 last:border-0">
                        <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed mb-1">{src.text}</p>
                        <p className="text-xs text-gray-400 dark:text-gray-500">
                          {src.student_name} — {src.assignment_name}
                        </p>
                      </div>
                    ))}
                    {(activeEl.sources?.length || 0) > sourceLimit && (
                      <button onClick={() => setSourceLimit(sourceLimit + 20)}
                        className="text-xs text-primary hover:underline italic">
                        +{activeEl.sources.length - sourceLimit} more
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {!data?.total_sentences && !loading && (
        <EmptyState message="No submission text available. Submissions need body text (not just file uploads)." />
      )}

      {/* Save / Export Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center" onClick={() => setShowModal(false)}>
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl border dark:border-gray-700 w-full max-w-lg mx-4 max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-700">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Save / Export Query</h3>
              <button onClick={() => setShowModal(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 text-xl leading-none">&times;</button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-6">
              {/* Current query summary */}
              {rootWord && (
                <div className="bg-gray-50 dark:bg-gray-900 rounded-lg p-3">
                  <h4 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-2">Current Query</h4>
                  <div className="flex flex-wrap gap-2 text-sm">
                    <span className="px-2 py-0.5 bg-primary/10 text-primary rounded font-medium">"{rootWord}"</span>
                    <span className="px-2 py-0.5 bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded">{direction === 'suffix' ? 'After →' : '← Before'}</span>
                    {caseSensitive && <span className="px-2 py-0.5 bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded">Case sensitive</span>}
                    <span className="px-2 py-0.5 bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded">{terms.find(t => t.id === selectedTermId)?.name || 'All Terms'}</span>
                    <span className="px-2 py-0.5 bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded">{selectedCode || 'All Courses'}</span>
                  </div>
                </div>
              )}

              {/* Save section */}
              <div>
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">Save Query</h4>
                <div className="flex gap-2">
                  <input type="text" value={saveName} onChange={(e) => setSaveName(e.target.value)}
                    placeholder="Name this query..." onKeyDown={(e) => { if (e.key === 'Enter') handleSaveQuery() }}
                    className="flex-1 border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300" />
                  <button onClick={handleSaveQuery} disabled={!saveName.trim() || !rootWord}
                    className="px-4 py-1.5 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90 disabled:opacity-50">
                    Save
                  </button>
                </div>
              </div>

              {/* Export section */}
              <div>
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">Export</h4>
                <button onClick={handleExportCSV} disabled={!rootWord || !data?.sentences?.length}
                  className="px-4 py-1.5 bg-green-600 text-white rounded-md text-sm font-medium hover:bg-green-700 disabled:opacity-50">
                  Download CSV
                </button>
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-1.5">
                  Exports all matching sentences with student and assignment attribution.
                </p>
              </div>

              {/* Saved queries list */}
              {savedQueries.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">Saved Queries</h4>
                  <div className="space-y-2">
                    {savedQueries.map((q) => (
                      <div key={q.id} className="flex items-center justify-between bg-gray-50 dark:bg-gray-900 rounded-lg px-3 py-2 group">
                        <div className="flex-1 min-w-0 mr-3">
                          <p className="text-sm font-medium text-gray-800 dark:text-gray-200 truncate">{q.name}</p>
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            <span className="text-xs text-primary font-medium">"{q.rootWord}"</span>
                            <span className="text-xs text-gray-400">{q.direction === 'suffix' ? '→' : '←'}</span>
                            {q.caseSensitive && <span className="text-xs text-gray-400">Aa</span>}
                            {q.termName && <span className="text-xs text-gray-400">· {q.termName}</span>}
                            {q.courseName && <span className="text-xs text-gray-400">· {q.courseName}</span>}
                            <span className="text-xs text-gray-400">· {new Date(q.savedAt).toLocaleDateString()}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <button onClick={() => handleLoadQuery(q)}
                            className="px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/10 rounded">
                            Load
                          </button>
                          <button onClick={() => handleDeleteQuery(q.id)}
                            className="px-2 py-1 text-xs text-gray-400 hover:text-red-500 rounded">
                            &times;
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ============================================================
// 7. AT-RISK STUDENTS
// ============================================================
function AtRiskStudents({ courses, syncCourse }) {
  const [courseId, setCourseId] = useState(() => courses.length > 0 ? courses[0].id : null)

  useEffect(() => {
    if (courses.length > 0 && !courseId) setCourseId(courses[0].id)
  }, [courses.length])

  const url = courseId ? `/api/analytics/at-risk/${courseId}` : null
  const { data, loading, syncing } = useAnalytics('atrisk', url, { courseId, syncCourse })

  if (courses.length === 0) return <EmptyState message="No courses synced." />
  if (syncing) return <><CourseSelect courses={courses} value={courseId} onChange={setCourseId} allLabel={null} /><SyncingBanner /></>
  if (loading) return <div className="text-gray-500 dark:text-gray-400 text-sm">Loading...</div>
  if (!data || !data.students?.length) return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={courses} value={courseId} onChange={setCourseId} allLabel={null} />
      </div>
      <EmptyState message="No student data available." />
    </div>
  )

  const { students, summary } = data

  const riskColor = (score) => {
    if (score >= 50) return { bg: 'bg-red-100 dark:bg-red-900/40', text: 'text-red-800 dark:text-red-300', bar: 'bg-red-500' }
    if (score >= 25) return { bg: 'bg-amber-100 dark:bg-amber-900/40', text: 'text-amber-800 dark:text-amber-300', bar: 'bg-amber-500' }
    return { bg: 'bg-green-100 dark:bg-green-900/40', text: 'text-green-800 dark:text-green-300', bar: 'bg-green-500' }
  }

  const statusColor = (s) => {
    if (s === 'on-track') return 'text-green-600'
    if (s === 'behind') return 'text-amber-600'
    return 'text-red-600'
  }

  return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={courses} value={courseId} onChange={setCourseId} allLabel={null} />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatCard label="Total Students" value={summary.total} />
        <StatCard label="High Risk" value={summary.high_risk} color="text-red-600" sub="score ≥ 50" />
        <StatCard label="Medium Risk" value={summary.medium_risk} color="text-amber-600" sub="score 25–49" />
        <StatCard label="Low Risk" value={summary.low_risk} color="text-green-600" sub="score < 25" />
      </div>

      <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 overflow-hidden">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-900">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Student</th>
              <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Risk</th>
              <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Status</th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Completion</th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Avg Words</th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Late</th>
              <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Recent (14d)</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Factors</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
            {students.map((s) => {
              const rc = riskColor(s.risk_score)
              return (
                <tr key={s.student_id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                  <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">{s.name}</td>
                  <td className="px-4 py-3 text-center">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${rc.bg} ${rc.text}`}>
                      {s.risk_score}
                    </span>
                  </td>
                  <td className={`px-4 py-3 text-sm text-center font-medium ${statusColor(s.status)}`}>
                    {s.status === 'on-track' ? 'On Track' : s.status === 'behind' ? 'Behind' : 'Failing'}
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 text-right">
                    {s.submitted}/{s.total_assignments} ({s.completion_rate}%)
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 text-right">{s.avg_word_count || '—'}</td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 text-right">{s.late_count}</td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 text-right">{s.recent_submissions}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {s.risk_factors.map((f, i) => (
                        <span key={i} className="inline-flex items-center px-1.5 py-0.5 rounded text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400">
                          {f}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ============================================================
// 7. TERM-OVER-TERM COMPARISON
// ============================================================
function TermComparison({ courses, syncCourse }) {
  const url = '/api/analytics/term-comparison'
  const { data, loading, syncing } = useAnalytics('terms', url, { courseId: null, syncCourse })

  if (syncing) return <SyncingBanner />
  if (loading) return <div className="text-gray-500 dark:text-gray-400 text-sm">Loading...</div>
  if (!data || !data.groups?.length) return <EmptyState message="Need courses from multiple terms to see comparisons. Sync courses from at least two terms." />

  return (
    <div className="space-y-6">
      {data.groups.map((group) => (
        <div key={group.course_code} className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 p-5">
          <h3 className="text-md font-semibold text-gray-800 dark:text-gray-200 mb-4">{group.course_code}</h3>

          <div className="space-y-3 mb-5">
            {group.terms.map((t) => (
              <div key={t.course_id}>
                <div className="flex items-center justify-between text-sm mb-1">
                  <span className="text-gray-600 dark:text-gray-400">{t.term_name}</span>
                  <span className="font-medium text-gray-700 dark:text-gray-300">{t.pass_rate}% pass ({t.pass_count}/{t.enrolled})</span>
                </div>
                <div className="flex h-6 rounded-full overflow-hidden bg-gray-100 dark:bg-gray-700">
                  <div className="bg-green-500 h-full flex items-center justify-center text-white text-xs" style={{ width: `${t.pass_rate}%` }}>
                    {t.pass_rate >= 15 && `${t.pass_rate}%`}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-t dark:border-gray-700">
                <th className="py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Term</th>
                <th className="py-2 text-right text-xs font-medium text-gray-500 dark:text-gray-400">Enrolled</th>
                <th className="py-2 text-right text-xs font-medium text-gray-500 dark:text-gray-400">Pass</th>
                <th className="py-2 text-right text-xs font-medium text-gray-500 dark:text-gray-400">On Track</th>
                <th className="py-2 text-right text-xs font-medium text-gray-500 dark:text-gray-400">Behind</th>
                <th className="py-2 text-right text-xs font-medium text-gray-500 dark:text-gray-400">Failing</th>
              </tr>
            </thead>
            <tbody>
              {group.terms.map((t) => (
                <tr key={t.course_id} className="border-t dark:border-gray-700">
                  <td className="py-2 text-gray-700 dark:text-gray-300">{t.term_name}</td>
                  <td className="py-2 text-right text-gray-600 dark:text-gray-400">{t.enrolled}</td>
                  <td className="py-2 text-right text-green-600 font-medium">{t.pass_count}</td>
                  <td className="py-2 text-right text-green-600">{t.on_track}</td>
                  <td className="py-2 text-right text-amber-600">{t.behind}</td>
                  <td className="py-2 text-right text-red-600">{t.failing}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}

// ============================================================
// 6. GRADE EXPORT
// ============================================================
function GradeExport({ courses, syncCourse }) {
  const [selectedCourseId, setSelectedCourseId] = useState(() => courses.length > 0 ? courses[0].id : null)
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState(null)
  const [showSmartsheet, setShowSmartsheet] = useState(false)
  const [ssOptions, setSsOptions] = useState({
    // Grading
    grades: true,
    completionMatrix: true,
    gradeOverrides: false,
    // Analytics
    paceDistribution: true,
    submissionVelocity: false,
    submissionQuality: false,
    studentAttention: true,
    // Reports
    termComparison: false,
    moduleHeatmap: false,
    // Messages
    messageLog: false,
    messageEffectiveness: false,
    // Options
    includeStudentNames: true,
    includeTimestamps: true,
    separateSheetPerCourse: false,
  })
  const [ssPushing, setSsPushing] = useState(false)
  const [ssResult, setSsResult] = useState(null)
  const syncRef = useRef(syncCourse)
  syncRef.current = syncCourse

  useEffect(() => {
    if (courses.length > 0 && !selectedCourseId) setSelectedCourseId(courses[0].id)
  }, [courses.length])

  const handlePreview = async () => {
    if (!selectedCourseId) return
    setLoading(true)
    setError(null)
    setPreview(null)
    if (!syncedCourseIds.has(selectedCourseId)) {
      setSyncing(true)
      await ensureSynced(selectedCourseId, syncRef.current)
      setSyncing(false)
    }
    try {
      const res = await fetch(`/api/courses/${selectedCourseId}/report/preview`)
      if (!res.ok) throw new Error('Failed to fetch report preview')
      setPreview(await res.json())
    } catch (e) {
      setError(e.message)
    }
    setLoading(false)
  }

  const handleExportCSV = async () => {
    if (!selectedCourseId) return
    setExporting(true)
    try {
      const res = await fetch(`/api/courses/${selectedCourseId}/report/export`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `grades_${selectedCourseId}.csv`
      a.click()
    } catch {
      setError('Failed to export CSV')
    }
    setExporting(false)
  }

  const handleRegistrarExport = async () => {
    if (!selectedCourseId) return
    setExporting(true)
    try {
      const res = await fetch(`/api/courses/${selectedCourseId}/grades/registrar-export`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `registrar_${selectedCourseId}.csv`
      a.click()
    } catch {
      setError('Failed to export registrar CSV')
    }
    setExporting(false)
  }

  const summary = useMemo(() => {
    if (!preview?.students) return { pass: 0, nopass: 0, total: 0 }
    const pass = preview.students.filter((s) => s.grade === 'P').length
    return { pass, nopass: preview.students.length - pass, total: preview.students.length }
  }, [preview])

  const sortedStudents = useMemo(() => {
    if (!preview?.students) return []
    return [...preview.students].sort((a, b) => a.name.localeCompare(b.name))
  }, [preview])

  return (
    <div>
      <div className="flex items-center gap-3 mb-5">
        <CourseSelect courses={courses} value={selectedCourseId} onChange={setSelectedCourseId} allLabel={null} />
        <button
          onClick={handlePreview}
          disabled={loading || !selectedCourseId}
          className="px-4 py-1.5 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90 disabled:opacity-50"
        >
          {loading ? 'Loading...' : 'Preview'}
        </button>
        {preview && (
          <>
            <button onClick={handleExportCSV} disabled={exporting} className="px-4 py-1.5 bg-green-600 text-white rounded-md text-sm font-medium hover:bg-green-700 disabled:opacity-50">
              Export CSV
            </button>
            <button onClick={() => setShowSmartsheet(true)} className="px-4 py-1.5 bg-emerald-600 text-white rounded-md text-sm font-medium hover:bg-emerald-700 flex items-center gap-1.5">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M3 14h18M3 6h18M3 18h18" /></svg>
              GW Smartsheet Push
            </button>
            <button onClick={handleRegistrarExport} disabled={exporting} className="px-4 py-1.5 bg-blue-600 text-white rounded-md text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
              Registrar Export
            </button>
          </>
        )}
      </div>

      {syncing && <SyncingBanner />}
      {error && <div className="bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400 text-sm p-4 rounded-lg mb-4">{error}</div>}

      {preview && (
        <>
          <div className="flex gap-4 mb-4">
            <StatCard label="Pass" value={summary.pass} color="text-green-600" />
            <StatCard label="No Pass" value={summary.nopass} color="text-red-600" />
            <StatCard label="Total" value={summary.total} />
          </div>

          <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 overflow-hidden">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Name</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Credit Hours</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Modules</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {sortedStudents.map((s) => (
                  <tr key={s.student_id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                    <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">{s.name}</td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{s.credit_hours || '—'}</td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">
                      {s.modules_completed != null ? `${s.modules_completed} / ${s.modules_needed}` : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        s.grade === 'P' ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300' : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
                      }`}>
                        {s.grade === 'P' ? 'Pass' : 'No Pass'}
                      </span>
                      {s.is_overridden && (
                        <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                          Override
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!preview && !loading && !error && (
        <EmptyState message="Select a course and click Preview to see the grade report." />
      )}

      {/* GW Smartsheet Push Modal */}
      {showSmartsheet && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center" onClick={() => setShowSmartsheet(false)}>
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl border dark:border-gray-700 w-full max-w-xl mx-4 max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-700">
              <div className="flex items-center gap-2">
                <svg className="w-5 h-5 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M3 14h18M3 6h18M3 18h18" /></svg>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">GW Smartsheet Push</h3>
              </div>
              <button onClick={() => setShowSmartsheet(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 text-xl leading-none">&times;</button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-5">
              {/* Course context */}
              <div className="bg-gray-50 dark:bg-gray-900 rounded-lg p-3">
                <p className="text-sm text-gray-700 dark:text-gray-300">
                  Pushing data for <span className="font-semibold">{courses.find(c => c.id === selectedCourseId)?.course_code || 'selected course'}</span>
                </p>
              </div>

              {/* Grading Data */}
              <div>
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-primary" />
                  Grading Data
                </h4>
                <div className="space-y-2 pl-3.5">
                  <SsCheckbox label="Current grades (P/NP per student)" checked={ssOptions.grades}
                    onChange={(v) => setSsOptions({...ssOptions, grades: v})} />
                  <SsCheckbox label="Completion matrix (modules/assignments per student)" checked={ssOptions.completionMatrix}
                    onChange={(v) => setSsOptions({...ssOptions, completionMatrix: v})} />
                  <SsCheckbox label="Grade overrides & instructor notes" checked={ssOptions.gradeOverrides}
                    onChange={(v) => setSsOptions({...ssOptions, gradeOverrides: v})} />
                </div>
              </div>

              {/* Analytics */}
              <div>
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  Analytics & Insights
                </h4>
                <div className="space-y-2 pl-3.5">
                  <SsCheckbox label="Pace distribution (on-track / behind / failing counts)" checked={ssOptions.paceDistribution}
                    onChange={(v) => setSsOptions({...ssOptions, paceDistribution: v})} />
                  <SsCheckbox label="Submission velocity (submission rate over time)" checked={ssOptions.submissionVelocity}
                    onChange={(v) => setSsOptions({...ssOptions, submissionVelocity: v})} />
                  <SsCheckbox label="Submission quality (word count, voice, vocab, coverage)" checked={ssOptions.submissionQuality}
                    onChange={(v) => setSsOptions({...ssOptions, submissionQuality: v})} />
                  <SsCheckbox label="Student attention scores (risk signals & factors)" checked={ssOptions.studentAttention}
                    onChange={(v) => setSsOptions({...ssOptions, studentAttention: v})} />
                </div>
              </div>

              {/* Reports */}
              <div>
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-green-500" />
                  Reports
                </h4>
                <div className="space-y-2 pl-3.5">
                  <SsCheckbox label="Module heatmap (per-module completion rates)" checked={ssOptions.moduleHeatmap}
                    onChange={(v) => setSsOptions({...ssOptions, moduleHeatmap: v})} />
                  <SsCheckbox label="Term comparison (cross-term pass rates)" checked={ssOptions.termComparison}
                    onChange={(v) => setSsOptions({...ssOptions, termComparison: v})} />
                </div>
              </div>

              {/* Messages */}
              <div>
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-500" />
                  Messaging
                </h4>
                <div className="space-y-2 pl-3.5">
                  <SsCheckbox label="Message log (sent messages with templates & recipients)" checked={ssOptions.messageLog}
                    onChange={(v) => setSsOptions({...ssOptions, messageLog: v})} />
                  <SsCheckbox label="Message effectiveness (response rates & outcomes)" checked={ssOptions.messageEffectiveness}
                    onChange={(v) => setSsOptions({...ssOptions, messageEffectiveness: v})} />
                </div>
              </div>

              {/* Options */}
              <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">Options</h4>
                <div className="space-y-2 pl-3.5">
                  <SsCheckbox label="Include student names (uncheck for anonymized export)" checked={ssOptions.includeStudentNames}
                    onChange={(v) => setSsOptions({...ssOptions, includeStudentNames: v})} />
                  <SsCheckbox label="Include timestamps (submission dates, message dates)" checked={ssOptions.includeTimestamps}
                    onChange={(v) => setSsOptions({...ssOptions, includeTimestamps: v})} />
                  <SsCheckbox label="Separate sheet per course (when multiple sections)" checked={ssOptions.separateSheetPerCourse}
                    onChange={(v) => setSsOptions({...ssOptions, separateSheetPerCourse: v})} />
                </div>
              </div>

              {/* Result feedback */}
              {ssResult && (
                <div className={`rounded-lg p-3 text-sm ${ssResult.ok
                  ? 'bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400'
                  : 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400'}`}>
                  {ssResult.message}
                </div>
              )}
            </div>

            <div className="px-5 py-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <p className="text-xs text-gray-400 dark:text-gray-500">
                {Object.entries(ssOptions).filter(([k, v]) => v && k !== 'includeStudentNames' && k !== 'includeTimestamps' && k !== 'separateSheetPerCourse').length} datasets selected
              </p>
              <div className="flex gap-2">
                <button onClick={() => setShowSmartsheet(false)}
                  className="px-4 py-1.5 text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md">
                  Cancel
                </button>
                <button
                  onClick={async () => {
                    setSsPushing(true)
                    setSsResult(null)
                    try {
                      const res = await fetch('/api/smartsheet/push', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ course_id: selectedCourseId, options: ssOptions }),
                      })
                      const data = await res.json()
                      setSsResult({ ok: res.ok, message: data.message || (res.ok ? 'Push complete.' : 'Push failed.') })
                    } catch {
                      setSsResult({ ok: false, message: 'Failed to connect to server.' })
                    }
                    setSsPushing(false)
                  }}
                  disabled={ssPushing || !Object.entries(ssOptions).some(([k, v]) => v && k !== 'includeStudentNames' && k !== 'includeTimestamps' && k !== 'separateSheetPerCourse')}
                  className="px-4 py-1.5 bg-emerald-600 text-white rounded-md text-sm font-medium hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {ssPushing ? (
                    <><svg className="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg> Pushing...</>
                  ) : 'Push to Smartsheet'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SsCheckbox({ label, checked, onChange }) {
  return (
    <label className="flex items-start gap-2 cursor-pointer group">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 rounded border-gray-300 dark:border-gray-600 text-emerald-600 focus:ring-emerald-500" />
      <span className="text-sm text-gray-600 dark:text-gray-400 group-hover:text-gray-800 dark:group-hover:text-gray-200">
        {label}
      </span>
    </label>
  )
}
