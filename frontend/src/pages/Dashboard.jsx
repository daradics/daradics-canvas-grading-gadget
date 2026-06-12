import { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApp } from '../components/AppContext'

export default function Dashboard() {
  const navigate = useNavigate()
  const { courses: localCourses, fetchCourses, terms, selectedTermId, setSelectedTermId, addToast } = useApp()

  const [health, setHealth] = useState(null)
  const [canvasCourses, setCanvasCourses] = useState([])
  const [courseStats, setCourseStats] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [tokenStatus, setTokenStatus] = useState(null)
  const [loadingCourseId, setLoadingCourseId] = useState(null) // which course is currently loading
  const [loadingAll, setLoadingAll] = useState(false)

  useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json())
      .then(setHealth)
      .catch(() => setHealth({ status: 'error', database: 'unreachable' }))

    fetch('/api/canvas/validate-token', { method: 'POST' })
      .then((res) => res.json())
      .then(setTokenStatus)
      .catch(() => setTokenStatus({ valid: false, message: 'Could not check token' }))

    setLoading(true)
    fetch('/api/canvas/courses')
      .then((res) => {
        if (!res.ok) throw new Error(`Canvas API error (${res.status})`)
        return res.json()
      })
      .then((data) => {
        setCanvasCourses(data)
        setLoading(false)
      })
      .catch((err) => {
        setError(err.message)
        setLoading(false)
      })
  }, [])

  // Auto-select term from Canvas courses if none selected and terms exist
  useEffect(() => {
    if (!selectedTermId && terms.length > 0 && canvasCourses.length > 0) {
      const canvasTermIds = new Set(canvasCourses.map((c) => c.term?.id).filter(Boolean))
      const matchingTerm = terms.find((t) => canvasTermIds.has(t.canvas_term_id))
      if (matchingTerm) {
        setSelectedTermId(matchingTerm.id)
      }
    }
  }, [terms, canvasCourses, selectedTermId, setSelectedTermId])

  // Fetch stats for synced courses
  useEffect(() => {
    localCourses.forEach((c) => {
      fetch(`/api/courses/${c.id}/completion-matrix`)
        .then((r) => r.json())
        .then((data) => {
          const stats = { total: 0, 'on-track': 0, behind: 0, failing: 0 }
          data.students?.forEach((s) => {
            stats.total++
            if (stats[s.status] !== undefined) stats[s.status]++
          })
          setCourseStats((prev) => ({ ...prev, [c.id]: stats }))
        })
        .catch(() => {})
    })
  }, [localCourses])

  const selectedCanvasTermId = useMemo(() => {
    if (!selectedTermId) return null
    const term = terms.find((t) => t.id === selectedTermId)
    return term?.canvas_term_id || null
  }, [selectedTermId, terms])

  const termCourses = useMemo(() => {
    if (!selectedCanvasTermId) return canvasCourses
    return canvasCourses.filter((c) => c.term?.id === selectedCanvasTermId)
  }, [canvasCourses, selectedCanvasTermId])

  const selectedTermName = useMemo(() => {
    if (!selectedTermId) return null
    return terms.find((t) => t.id === selectedTermId)?.name || null
  }, [selectedTermId, terms])

  const gwCourses = termCourses

  const getLocalCourse = (canvasCourseId) =>
    localCourses.find((lc) => lc.canvas_course_id === canvasCourseId)

  const isBusy = loadingCourseId !== null || loadingAll

  const handleCourseClick = async (canvasCourseId) => {
    if (isBusy) return
    setLoadingCourseId(canvasCourseId)
    try {
      const res = await fetch('/api/canvas/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ canvas_course_ids: [canvasCourseId] }),
      })
      if (res.ok) {
        const courses = await fetchCourses()
        const updated = courses.find((c) => c.canvas_course_id === canvasCourseId)
        if (updated) {
          navigate(`/course/${updated.id}`)
        }
      } else {
        addToast('Failed to load course data', 'error')
      }
    } catch (e) {
      addToast('Failed to load course data from Canvas', 'error')
    }
    setLoadingCourseId(null)
  }

  const handleLoadAll = async () => {
    if (isBusy) return
    const ids = gwCourses.map((c) => c.id)
    if (ids.length === 0) return
    setLoadingAll(true)
    try {
      const res = await fetch('/api/canvas/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ canvas_course_ids: ids }),
      })
      if (res.ok) {
        await fetchCourses()
        addToast(`Loaded ${ids.length} courses from Canvas`)
      } else {
        addToast('Failed to load courses', 'error')
      }
    } catch (e) {
      addToast('Failed to load course data', 'error')
    }
    setLoadingAll(false)
  }

  const Spinner = () => (
    <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  )

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Dashboard</h2>
        <div className="flex items-center gap-3">
          {!loading && gwCourses.length > 0 && (
            <button
              onClick={handleLoadAll}
              disabled={isBusy}
              className="px-3 py-1.5 bg-primary text-white rounded-md text-sm hover:bg-primary/90 disabled:opacity-50 flex items-center gap-2"
            >
              {loadingAll && <Spinner />}
              {loadingAll ? 'Loading all courses...' : 'Load All Courses'}
            </button>
          )}
        </div>
      </div>

      {tokenStatus && (
        <div
          className={`mb-4 p-3 rounded text-sm ${
            tokenStatus.valid
              ? 'bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400'
              : 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400'
          }`}
        >
          Canvas API: {tokenStatus.message}
          {tokenStatus.user && ` (${tokenStatus.user.name})`}
        </div>
      )}

      {loading && (
        <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400 mb-6">
          <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          Loading courses from Canvas...
        </div>
      )}

      {error && (
        <div className="mb-6 p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      {/* GW Course Cards */}
      {!loading && gwCourses.length > 0 && (
        <>
          <h3 className="text-lg font-semibold text-gray-700 dark:text-gray-300 mb-3">
            GW Courses {selectedTermName && `— ${selectedTermName}`}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            {gwCourses.map((course) => {
              const local = getLocalCourse(course.id)
              const stats = local ? courseStats[local.id] : null
              const isThisLoading = loadingCourseId === course.id

              return (
                <div
                  key={course.id}
                  onClick={() => handleCourseClick(course.id)}
                  className={`bg-white dark:bg-gray-800 rounded-lg shadow dark:shadow-gray-900/50 p-5 border border-gray-200 dark:border-gray-700 transition-colors cursor-pointer ${
                    isThisLoading
                      ? 'border-primary bg-blue-50/30 dark:bg-blue-900/20'
                      : isBusy
                        ? 'opacity-50 pointer-events-none'
                        : 'hover:border-primary'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <h4 className="text-md font-semibold text-primary">
                        {course.course_code || course.name}
                      </h4>
                      <p className="text-gray-600 dark:text-gray-400 text-sm mt-1">{course.name}</p>
                    </div>
                    {isThisLoading && (
                      <div className="text-primary">
                        <Spinner />
                      </div>
                    )}
                  </div>

                  {isThisLoading && (
                    <p className="text-xs text-primary mt-3 flex items-center gap-1.5">
                      Fetching live data from Canvas...
                    </p>
                  )}

                  {!isThisLoading && stats && stats.total > 0 && (
                    <div className="flex gap-3 mt-3">
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        {stats.total} students
                      </span>
                      <span className="text-xs text-green-600 dark:text-green-400">
                        {stats['on-track']} on track
                      </span>
                      {stats.behind > 0 && (
                        <span className="text-xs text-amber-600 dark:text-amber-400">
                          {stats.behind} behind
                        </span>
                      )}
                      {stats.failing > 0 && (
                        <span className="text-xs text-red-600 dark:text-red-400">
                          {stats.failing} failing
                        </span>
                      )}
                    </div>
                  )}

                  {!isThisLoading && (!stats || stats.total === 0) && (
                    <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">
                      Click to load live data from Canvas
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}

      {!loading && termCourses.length === 0 && !error && (
        <div className="text-gray-500 dark:text-gray-400 text-sm">
          No courses found{selectedTermName ? ` for ${selectedTermName}` : ''}.
        </div>
      )}

      {health && (
        <div
          className={`mt-6 p-3 rounded text-sm ${
            health.database === 'connected'
              ? 'bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400'
              : 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400'
          }`}
        >
          System: {health.status} | Database: {health.database}
        </div>
      )}
    </div>
  )
}
