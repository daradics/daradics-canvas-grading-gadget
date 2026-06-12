import { useState, useEffect } from 'react'

export default function Settings() {
  // --- Term state ---
  const [terms, setTerms] = useState([])
  const [termsLoading, setTermsLoading] = useState(true)
  const [termForm, setTermForm] = useState({ name: '', start_date: '', end_date: '', canvas_term_id: '' })
  const [termError, setTermError] = useState(null)
  const [termSaving, setTermSaving] = useState(false)

  // --- Course state ---
  const [courses, setCourses] = useState([])
  const [coursesLoading, setCoursesLoading] = useState(true)
  const [courseForm, setCourseForm] = useState({ name: '', course_code: '', canvas_course_id: '', course_type: '188' })
  const [courseError, setCourseError] = useState(null)
  const [courseSaving, setCourseSaving] = useState(false)

  // --- Fetch terms ---
  const fetchTerms = () => {
    setTermsLoading(true)
    fetch('/api/terms')
      .then((r) => r.json())
      .then((data) => {
        setTerms(data)
        setTermsLoading(false)
      })
      .catch(() => setTermsLoading(false))
  }

  // --- Fetch courses ---
  const fetchCourses = () => {
    setCoursesLoading(true)
    fetch('/api/courses')
      .then((r) => r.json())
      .then((data) => {
        setCourses(data)
        setCoursesLoading(false)
      })
      .catch(() => setCoursesLoading(false))
  }

  useEffect(() => {
    fetchTerms()
    fetchCourses()
  }, [])

  // --- Term handlers ---
  const handleTermSubmit = async (e) => {
    e.preventDefault()
    setTermError(null)

    if (termForm.start_date && termForm.end_date && termForm.end_date <= termForm.start_date) {
      setTermError('End date must be after start date.')
      return
    }

    setTermSaving(true)
    try {
      const payload = {
        name: termForm.name,
        start_date: termForm.start_date || null,
        end_date: termForm.end_date || null,
        canvas_term_id: termForm.canvas_term_id ? Number(termForm.canvas_term_id) : null,
      }
      const res = await fetch('/api/terms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Failed to create term')
      }
      setTermForm({ name: '', start_date: '', end_date: '', canvas_term_id: '' })
      fetchTerms()
    } catch (err) {
      setTermError(err.message)
    }
    setTermSaving(false)
  }

  const handleArchiveTerm = async (termId) => {
    try {
      const res = await fetch(`/api/terms/${termId}/archive`, { method: 'POST' })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Failed to archive term')
      }
      fetchTerms()
    } catch (err) {
      setTermError(err.message)
    }
  }

  // --- Course handlers ---
  const handleCourseSubmit = async (e) => {
    e.preventDefault()
    setCourseError(null)

    setCourseSaving(true)
    try {
      const payload = {
        name: courseForm.name,
        course_code: courseForm.course_code,
        canvas_course_id: courseForm.canvas_course_id ? Number(courseForm.canvas_course_id) : null,
        course_type: courseForm.course_type,
      }
      const res = await fetch('/api/courses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Failed to create course')
      }
      setCourseForm({ name: '', course_code: '', canvas_course_id: '', course_type: '188' })
      fetchCourses()
    } catch (err) {
      setCourseError(err.message)
    }
    setCourseSaving(false)
  }

  return (
    <div>
      <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-6">Settings</h2>

      {/* ========== Term Management ========== */}
      <section className="mb-10">
        <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-200 mb-4">Term Management</h3>

        {/* Term list */}
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 overflow-hidden mb-4">
          {termsLoading ? (
            <div className="px-4 py-6 text-gray-500 dark:text-gray-400 text-sm text-center">Loading terms...</div>
          ) : terms.length === 0 ? (
            <div className="px-4 py-6 text-gray-400 dark:text-gray-500 text-sm text-center">No terms yet. Create one below.</div>
          ) : (
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Name</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Start Date</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">End Date</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Status</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {terms.map((t) => (
                  <tr key={t.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                    <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">{t.name}</td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{t.start_date || '—'}</td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{t.end_date || '—'}</td>
                    <td className="px-4 py-3">
                      {t.is_active ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300">
                          Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400">
                          Archived
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {t.is_active && (
                        <button
                          onClick={() => handleArchiveTerm(t.id)}
                          className="text-xs text-amber-600 hover:underline"
                        >
                          Archive
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Create Term form */}
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 p-5">
          <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3">Create Term</h4>
          {termError && (
            <div className="mb-3 p-2 bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400 text-sm rounded">{termError}</div>
          )}
          <form onSubmit={handleTermSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Name *</label>
              <input
                type="text"
                required
                value={termForm.name}
                onChange={(e) => setTermForm({ ...termForm, name: e.target.value })}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
                placeholder="Fall 2026"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Canvas Term ID</label>
              <input
                type="number"
                value={termForm.canvas_term_id}
                onChange={(e) => setTermForm({ ...termForm, canvas_term_id: e.target.value })}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
                placeholder="Optional"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Start Date</label>
              <input
                type="date"
                value={termForm.start_date}
                onChange={(e) => setTermForm({ ...termForm, start_date: e.target.value })}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">End Date</label>
              <input
                type="date"
                value={termForm.end_date}
                onChange={(e) => setTermForm({ ...termForm, end_date: e.target.value })}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={termSaving}
                className="px-4 py-1.5 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90 disabled:opacity-50"
              >
                {termSaving ? 'Creating...' : 'Create Term'}
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* ========== Course Setup ========== */}
      <section>
        <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-200 mb-4">Course Setup</h3>

        {/* Course list */}
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 overflow-hidden mb-4">
          {coursesLoading ? (
            <div className="px-4 py-6 text-gray-500 dark:text-gray-400 text-sm text-center">Loading courses...</div>
          ) : courses.length === 0 ? (
            <div className="px-4 py-6 text-gray-400 dark:text-gray-500 text-sm text-center">No courses yet. Add one below.</div>
          ) : (
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Name</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Code</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Type</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {courses.map((c) => (
                  <tr key={c.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                    <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">{c.name}</td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{c.course_code || '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        c.course_type === '188'
                          ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
                          : 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300'
                      }`}>
                        {c.course_type}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Add Course form */}
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 p-5">
          <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-3">Add Course</h4>
          {courseError && (
            <div className="mb-3 p-2 bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400 text-sm rounded">{courseError}</div>
          )}
          <form onSubmit={handleCourseSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Name *</label>
              <input
                type="text"
                required
                value={courseForm.name}
                onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
                placeholder="University Writing"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Course Code *</label>
              <input
                type="text"
                required
                value={courseForm.course_code}
                onChange={(e) => setCourseForm({ ...courseForm, course_code: e.target.value })}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
                placeholder="UW 1020-10"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Canvas Course ID *</label>
              <input
                type="number"
                required
                value={courseForm.canvas_course_id}
                onChange={(e) => setCourseForm({ ...courseForm, canvas_course_id: e.target.value })}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
                placeholder="12345"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Course Type *</label>
              <select
                value={courseForm.course_type}
                onChange={(e) => setCourseForm({ ...courseForm, course_type: e.target.value })}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
              >
                <option value="188">188</option>
                <option value="488">488</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={courseSaving}
                className="px-4 py-1.5 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90 disabled:opacity-50"
              >
                {courseSaving ? 'Adding...' : 'Add Course'}
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  )
}
