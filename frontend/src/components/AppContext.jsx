import { createContext, useContext, useState, useEffect, useCallback } from 'react'

const AppContext = createContext(null)

export function AppProvider({ children }) {
  const [allCourses, setAllCourses] = useState([])
  const [templates, setTemplates] = useState([])
  const [terms, setTerms] = useState([])
  const [selectedTermId, setSelectedTermIdState] = useState(() => {
    const saved = localStorage.getItem('gw_selected_term_id')
    return saved ? Number(saved) : null
  })
  const [loading, setLoading] = useState(true)
  const [toasts, setToasts] = useState([])
  const [syncingCourses, setSyncingCourses] = useState(new Set()) // track which courses are syncing

  // Theme state — persisted to localStorage, synced to <html> class
  const [theme, setThemeState] = useState(() => {
    const saved = localStorage.getItem('gw_theme')
    return saved || 'light'
  })

  const setTheme = useCallback((t) => {
    setThemeState(t)
    localStorage.setItem('gw_theme', t)
  }, [])

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'dark') {
      root.classList.add('dark')
    } else {
      root.classList.remove('dark')
    }
  }, [theme])

  const setSelectedTermId = useCallback((id) => {
    setSelectedTermIdState(id)
    if (id !== null) {
      localStorage.setItem('gw_selected_term_id', String(id))
    } else {
      localStorage.removeItem('gw_selected_term_id')
    }
  }, [])

  const fetchCourses = useCallback(() => {
    return fetch('/api/courses')
      .then((r) => r.json())
      .then((data) => { setAllCourses(data); return data })
      .catch(() => [])
  }, [])

  const fetchTemplates = useCallback(() => {
    return fetch('/api/message-templates')
      .then((r) => r.json())
      .then((data) => { setTemplates(data); return data })
      .catch(() => [])
  }, [])

  const fetchTerms = useCallback(() => {
    return fetch('/api/terms')
      .then((r) => r.json())
      .then((data) => { setTerms(data); return data })
      .catch(() => [])
  }, [])

  const syncCourse = useCallback(async (courseId) => {
    // courseId is the local DB id — look up canvas_course_id
    const course = allCourses.find((c) => c.id === courseId)
    if (!course) return false

    const canvasCourseId = course.canvas_course_id
    setSyncingCourses((prev) => new Set(prev).add(courseId))
    try {
      const res = await fetch('/api/canvas/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ canvas_course_ids: [canvasCourseId] }),
      })
      if (res.ok) {
        await fetchCourses()
        return true
      }
      return false
    } catch {
      return false
    } finally {
      setSyncingCourses((prev) => {
        const next = new Set(prev)
        next.delete(courseId)
        return next
      })
    }
  }, [allCourses, fetchCourses])

  useEffect(() => {
    Promise.all([fetchCourses(), fetchTemplates(), fetchTerms()]).finally(() => setLoading(false))
  }, [fetchCourses, fetchTemplates, fetchTerms])

  // Courses filtered by selected term
  const courses = selectedTermId
    ? allCourses.filter((c) => c.term_id === selectedTermId)
    : allCourses

  const addToast = useCallback((message, type = 'success', duration = 4000) => {
    const id = Date.now() + Math.random()
    setToasts((prev) => [...prev, { id, message, type }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, duration)
  }, [])

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  return (
    <AppContext.Provider value={{
      courses, allCourses, setCourses: setAllCourses, fetchCourses,
      templates, setTemplates, fetchTemplates,
      terms, fetchTerms,
      selectedTermId, setSelectedTermId,
      loading,
      syncCourse, syncingCourses,
      theme, setTheme,
      toasts, addToast, dismissToast,
    }}>
      {children}
      {/* Toast container */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`px-4 py-3 rounded-lg shadow-lg text-sm font-medium flex items-center gap-2 animate-slide-in ${
                t.type === 'success' ? 'bg-green-600 text-white' :
                t.type === 'error' ? 'bg-red-600 text-white' :
                'bg-gray-800 dark:bg-gray-200 text-white dark:text-gray-900'
              }`}
            >
              <span className="flex-1">{t.message}</span>
              <button onClick={() => dismissToast(t.id)} className="text-white/70 hover:text-white">&times;</button>
            </div>
          ))}
        </div>
      )}
    </AppContext.Provider>
  )
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used within AppProvider')
  return ctx
}
