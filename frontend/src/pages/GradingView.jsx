import { useState, useEffect, useMemo } from 'react'
import { useApp } from '../components/AppContext'

export default function GradingView() {
  const { courses, addToast } = useApp()
  const [selectedCourseId, setSelectedCourseId] = useState(null)
  const [grades, setGrades] = useState(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [syncPreview, setSyncPreview] = useState(null)
  const [showSyncModal, setShowSyncModal] = useState(false)
  const [syncHistory, setSyncHistory] = useState([])
  const [previewLoading, setPreviewLoading] = useState(false)

  useEffect(() => {
    if (courses.length > 0) {
      if (!selectedCourseId || !courses.find((c) => c.id === selectedCourseId)) {
        setSelectedCourseId(courses[0].id)
      }
    } else {
      setSelectedCourseId(null)
      setGrades(null)
    }
  }, [courses])

  useEffect(() => {
    if (!selectedCourseId) return
    setLoading(true)
    fetch(`/api/courses/${selectedCourseId}/grades`)
      .then((r) => r.json())
      .then((data) => {
        setGrades(data)
        setLoading(false)
      })
      .catch(() => setLoading(false))
    fetchSyncHistory()
  }, [selectedCourseId])

  const fetchSyncHistory = () => {
    if (!selectedCourseId) return
    fetch(`/api/courses/${selectedCourseId}/grades/sync-history`)
      .then((r) => r.json())
      .then(setSyncHistory)
      .catch(() => setSyncHistory([]))
  }

  const handleOverride = async (enrollmentId, currentGrade) => {
    const newGrade = currentGrade === 'P' ? 'NP' : 'P'
    try {
      await fetch(`/api/grades/${enrollmentId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grade: newGrade }),
      })
      const res = await fetch(`/api/courses/${selectedCourseId}/grades`)
      setGrades(await res.json())
      addToast(`Grade overridden to ${newGrade === 'P' ? 'Pass' : 'No Pass'}`, 'success')
    } catch (e) {
      addToast('Failed to override grade', 'error')
    }
  }

  const handlePreviewSync = async () => {
    setPreviewLoading(true)
    try {
      const res = await fetch(`/api/courses/${selectedCourseId}/grades/sync-preview`)
      const data = await res.json()
      setSyncPreview(data)
      setShowSyncModal(true)
    } catch (e) {
      addToast('Failed to load sync preview', 'error')
    }
    setPreviewLoading(false)
  }

  const handleConfirmSync = async () => {
    setSyncing(true)
    try {
      await fetch(`/api/courses/${selectedCourseId}/grades/sync`, { method: 'POST' })
      setShowSyncModal(false)
      setSyncPreview(null)
      // Refresh grades and history
      const res = await fetch(`/api/courses/${selectedCourseId}/grades`)
      setGrades(await res.json())
      fetchSyncHistory()
      addToast('Grades synced to Canvas successfully', 'success')
    } catch (e) {
      addToast('Grade sync failed', 'error')
    }
    setSyncing(false)
  }

  const summary = useMemo(() => {
    if (!grades?.grades) return { pass: 0, nopass: 0, total: 0 }
    const pass = grades.grades.filter((g) => (g.grade_override || g.grade) === 'P').length
    return { pass, nopass: grades.grades.length - pass, total: grades.grades.length }
  }, [grades])

  const sortedGrades = useMemo(() => {
    if (!grades?.grades) return []
    return [...grades.grades].sort((a, b) => a.name.localeCompare(b.name))
  }, [grades])

  if (loading && !grades) {
    return <div className="text-gray-500 dark:text-gray-400">Loading grades...</div>
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Grading</h2>
        <div className="flex items-center gap-3">
          <select
            value={selectedCourseId || ''}
            onChange={(e) => setSelectedCourseId(Number(e.target.value))}
            className="border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <button
            onClick={handlePreviewSync}
            disabled={previewLoading}
            className="px-4 py-1.5 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90 disabled:opacity-50"
          >
            {previewLoading ? 'Loading Preview...' : 'Sync to Canvas'}
          </button>
        </div>
      </div>

      {/* Summary */}
      {grades && (
        <div className="flex gap-4 mb-4">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 px-4 py-3">
            <span className="text-2xl font-bold text-green-600">{summary.pass}</span>
            <span className="text-sm text-gray-500 dark:text-gray-400 ml-2">Pass</span>
          </div>
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 px-4 py-3">
            <span className="text-2xl font-bold text-red-600">{summary.nopass}</span>
            <span className="text-sm text-gray-500 dark:text-gray-400 ml-2">No Pass</span>
          </div>
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow border dark:border-gray-700 px-4 py-3">
            <span className="text-2xl font-bold text-gray-700 dark:text-gray-300">{summary.total}</span>
            <span className="text-sm text-gray-500 dark:text-gray-400 ml-2">Total</span>
          </div>
        </div>
      )}

      {/* Grades table */}
      {grades && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 overflow-hidden">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Name</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Credit Hours</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Modules</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Grade</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {sortedGrades.map((g) => {
                const effectiveGrade = g.grade_override || g.grade
                const isOverridden = g.grade_override && g.grade_override !== g.grade
                return (
                  <tr key={g.enrollment_id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                    <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">{g.name}</td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{g.credit_hours || '—'}</td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">
                      {g.modules_completed !== undefined
                        ? `${g.modules_completed} / ${g.modules_needed}`
                        : g.report_submitted ? 'Submitted' : 'Not submitted'}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        effectiveGrade === 'P'
                          ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
                          : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
                      }`}>
                        {effectiveGrade === 'P' ? 'Pass' : 'No Pass'}
                      </span>
                      {isOverridden && (
                        <span className="ml-2 text-xs text-amber-600 font-medium">Override</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => handleOverride(g.enrollment_id, effectiveGrade)}
                        className="text-xs text-primary hover:underline"
                      >
                        {effectiveGrade === 'P' ? 'Set No Pass' : 'Set Pass'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Sync History */}
      {syncHistory.length > 0 && (
        <div className="mt-8">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-3">Sync History</h3>
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 overflow-hidden">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Date</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Total Synced</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Changed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {syncHistory.map((log) => (
                  <tr key={log.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">
                      {new Date(log.synced_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{log.total_synced}</td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{log.total_changed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sync Preview Modal */}
      {showSyncModal && syncPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="fixed inset-0 bg-black/50" onClick={() => setShowSyncModal(false)} />
          <div className="relative bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-2xl w-full mx-4 max-h-[80vh] flex flex-col">
            <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Sync Preview</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                {syncPreview.summary.unchanged} unchanged, {syncPreview.summary.np_to_p} will change to Pass, {syncPreview.summary.p_to_np} will change to No Pass
              </p>
            </div>
            <div className="overflow-y-auto flex-1 px-6 py-4">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Name</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Current</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Computed</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {syncPreview.students.map((s) => (
                    <tr
                      key={s.enrollment_id}
                      className={
                        !s.would_change
                          ? 'bg-gray-50 dark:bg-gray-900'
                          : s.computed_grade === 'P'
                          ? 'bg-green-50 dark:bg-green-900/30'
                          : 'bg-red-50 dark:bg-red-900/30'
                      }
                    >
                      <td className="px-3 py-2 text-sm text-gray-900 dark:text-gray-100">{s.name}</td>
                      <td className="px-3 py-2 text-sm text-gray-600 dark:text-gray-400">{s.current_grade}</td>
                      <td className="px-3 py-2 text-sm font-medium">
                        <span className={
                          s.computed_grade === 'P' ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'
                        }>
                          {s.computed_grade === 'P' ? 'Pass' : 'No Pass'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {!s.would_change ? (
                          <span className="text-gray-400 dark:text-gray-500">No change</span>
                        ) : s.computed_grade === 'P' ? (
                          <span className="text-green-600 font-medium">NP → P</span>
                        ) : (
                          <span className="text-red-600 font-medium">P → NP</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex justify-end gap-3">
              <button
                onClick={() => setShowSyncModal(false)}
                className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmSync}
                disabled={syncing}
                className="px-4 py-2 text-sm font-medium text-white bg-primary rounded-md hover:bg-primary/90 disabled:opacity-50"
              >
                {syncing ? 'Syncing...' : 'Confirm Sync'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
