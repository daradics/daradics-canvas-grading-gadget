import { useState, useEffect, useMemo, useRef } from 'react'
import { useParams, useSearchParams, useNavigate } from 'react-router-dom'
import { useApp } from '../components/AppContext'

const STATUS_COLORS = {
  'on-track': 'bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-300',
  behind: 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300',
  failing: 'bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-300',
}

const STATUS_DOT = {
  'on-track': 'bg-green-500',
  behind: 'bg-amber-500',
  failing: 'bg-red-500',
}

export default function CourseView() {
  const { courseId } = useParams()
  const navigate = useNavigate()
  const { allCourses, courses: termCourses, syncCourse, syncingCourses } = useApp()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab') || 'roster'
  const [selectedCourseId, setSelectedCourseId] = useState(Number(courseId))
  const [matrixData, setMatrixData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [sortKey, setSortKey] = useState('name')
  const [sortDir, setSortDir] = useState('asc')
  const [statusFilter, setStatusFilter] = useState('')
  const [messageModal, setMessageModal] = useState(null)
  const [templates, setTemplates] = useState([])
  const [modalTemplateId, setModalTemplateId] = useState(null)
  const [modalPreview, setModalPreview] = useState(null)
  const [modalSending, setModalSending] = useState(false)
  const [modalResult, setModalResult] = useState(null)
  const syncAttempted = useRef(new Set())

  // Update selectedCourseId when route param changes
  useEffect(() => {
    setSelectedCourseId(Number(courseId))
    setMatrixData(null)
    setLoading(true)
  }, [courseId])

  // Fetch completion matrix — auto-sync from Canvas if no data
  useEffect(() => {
    if (!selectedCourseId) return
    setLoading(true)

    const fetchMatrix = () => {
      fetch(`/api/courses/${selectedCourseId}/completion-matrix`)
        .then((r) => r.json())
        .then(async (data) => {
          if ((!data.students || data.students.length === 0) && !syncAttempted.current.has(selectedCourseId)) {
            // No data yet — auto-sync from Canvas
            setSyncing(true)
            const ok = await syncCourse(selectedCourseId)
            setSyncing(false)
            // Only mark as attempted if sync actually ran (not skipped due to missing allCourses)
            if (ok) syncAttempted.current.add(selectedCourseId)
            if (ok) {
              // Re-fetch after sync
              fetch(`/api/courses/${selectedCourseId}/completion-matrix`)
                .then((r) => r.json())
                .then((d) => { setMatrixData(d); setLoading(false) })
                .catch(() => setLoading(false))
            } else {
              setMatrixData(data)
              setLoading(false)
            }
          } else {
            setMatrixData(data)
            setLoading(false)
          }
        })
        .catch(() => setLoading(false))
    }

    fetchMatrix()
  }, [selectedCourseId, syncCourse])

  // Fetch templates for message modal
  useEffect(() => {
    fetch('/api/message-templates').then((r) => r.json()).then(setTemplates)
  }, [])

  const openMessageModal = (student) => {
    setMessageModal(student)
    setModalTemplateId(null)
    setModalPreview(null)
    setModalResult(null)
  }

  const handleModalPreview = async (templateId) => {
    setModalTemplateId(templateId)
    if (!templateId || !selectedCourseId || !messageModal) return
    const res = await fetch('/api/messages/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template_id: Number(templateId),
        student_id: messageModal.student_id,
        course_id: selectedCourseId,
      }),
    })
    setModalPreview(await res.json())
  }

  const handleModalSend = async () => {
    if (!modalPreview || !messageModal) return
    setModalSending(true)
    try {
      const res = await fetch('/api/messages/send-bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template_id: Number(modalTemplateId),
          student_ids: [messageModal.student_id],
          course_id: selectedCourseId,
        }),
      })
      setModalResult(await res.json())
    } catch (e) {
      setModalResult({ error: e.message })
    }
    setModalSending(false)
  }

  const handleSort = (key) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  const sortedStudents = useMemo(() => {
    if (!matrixData?.students) return []
    let list = [...matrixData.students]

    if (statusFilter) {
      list = list.filter((s) => s.status === statusFilter)
    }

    list.sort((a, b) => {
      let cmp = 0
      if (sortKey === 'name') {
        cmp = (a.sortable_name || a.name).localeCompare(
          b.sortable_name || b.name
        )
      } else if (sortKey === 'modules_completed') {
        cmp = a.modules_completed - b.modules_completed
      } else if (sortKey === 'status') {
        const order = { failing: 0, behind: 1, 'on-track': 2 }
        cmp = (order[a.status] || 0) - (order[b.status] || 0)
      } else if (sortKey === 'credit_hours') {
        cmp = (a.credit_hours || 0) - (b.credit_hours || 0)
      }
      return sortDir === 'desc' ? -cmp : cmp
    })
    return list
  }, [matrixData, sortKey, sortDir, statusFilter])

  const SortHeader = ({ label, field }) => (
    <th
      onClick={() => handleSort(field)}
      className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 select-none"
    >
      {label}
      {sortKey === field && (
        <span className="ml-1">{sortDir === 'asc' ? '▲' : '▼'}</span>
      )}
    </th>
  )

  const statusCounts = useMemo(() => {
    if (!matrixData?.students) return {}
    const counts = { 'on-track': 0, behind: 0, failing: 0 }
    matrixData.students.forEach((s) => {
      if (counts[s.status] !== undefined) counts[s.status]++
    })
    return counts
  }, [matrixData])

  // Loading / syncing state
  if (syncing || (loading && !matrixData)) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-gray-500 dark:text-gray-400">
        <svg className="animate-spin h-8 w-8 mb-4 text-primary" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        <p className="text-sm font-medium">
          {syncing ? 'Fetching live data from Canvas...' : 'Loading...'}
        </p>
        {syncing && (
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
            Pulling enrollments, assignments, and submissions
          </p>
        )}
      </div>
    )
  }

  if (!matrixData && !loading) {
    return (
      <div className="text-gray-500 dark:text-gray-400">
        No data available for this course.
      </div>
    )
  }

  return (
    <div>
      {/* Header with course selector */}
      <div className="flex items-center justify-between mb-4">
        <select
          value={Number(courseId)}
          onChange={(e) => navigate(`/course/${e.target.value}`)}
          className="text-2xl font-bold text-gray-900 dark:text-gray-100 bg-transparent border-none cursor-pointer pr-8 focus:outline-none focus:ring-2 focus:ring-primary/30 rounded dark:bg-gray-800"
        >
          {(termCourses.length > 0 ? termCourses : allCourses).map((c) => (
            <option key={c.id} value={c.id} className="dark:bg-gray-800 dark:text-gray-100">
              {c.course_code || c.name}{c.term_name ? ` — ${c.term_name}` : ''}
            </option>
          ))}
        </select>
      </div>

      {/* Status summary */}
      {matrixData && (
        <div className="flex gap-3 mb-4">
          {['on-track', 'behind', 'failing'].map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(statusFilter === s ? '' : s)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                statusFilter === s
                  ? STATUS_COLORS[s] + ' ring-2 ring-offset-1 ring-gray-300 dark:ring-gray-600 dark:ring-offset-gray-900'
                  : STATUS_COLORS[s] + ' opacity-80 hover:opacity-100'
              }`}
            >
              <span className={`inline-block w-2 h-2 rounded-full mr-1.5 ${STATUS_DOT[s]}`} />
              {s === 'on-track' ? 'On Track' : s === 'behind' ? 'Behind' : 'Failing'}
              : {statusCounts[s] || 0}
            </button>
          ))}
          {statusFilter && (
            <button
              onClick={() => setStatusFilter('')}
              className="px-3 py-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
            >
              Clear filter
            </button>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="border-b border-gray-200 dark:border-gray-700 mb-4">
        <nav className="flex gap-4">
          {['roster', 'matrix'].map((t) => (
            <button
              key={t}
              onClick={() => setSearchParams({ tab: t })}
              className={`pb-2 px-1 text-sm font-medium border-b-2 transition-colors ${
                tab === t
                  ? 'border-primary text-primary'
                  : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              {t === 'roster' ? 'Roster' : 'Completion Matrix'}
            </button>
          ))}
          <button
            onClick={() => navigate(`/speedgrader/${courseId}`)}
            className="pb-2 px-1 text-sm font-medium border-b-2 border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
          >
            SpeedGrader
          </button>
        </nav>
      </div>

      {/* Roster Tab */}
      {tab === 'roster' && matrixData && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow dark:shadow-gray-900/50 border border-gray-200 dark:border-gray-700 overflow-hidden">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <SortHeader label="Name" field="name" />
                <SortHeader label="Credit Hours" field="credit_hours" />
                <SortHeader label="Modules Completed" field="modules_completed" />
                <SortHeader label="Status" field="status" />
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {sortedStudents.map((s) => (
                <tr key={s.student_id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                  <td className="px-4 py-3 text-sm font-medium">
                    <button
                      onClick={() => navigate(`/student/${s.student_id}`)}
                      className="text-primary hover:underline text-left"
                    >
                      {s.name}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">
                    {s.credit_hours || '—'}
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">
                    {s.modules_completed} / {s.total_modules || s.modules_needed}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        STATUS_COLORS[s.status] || 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-200'
                      }`}
                    >
                      {s.status === 'on-track'
                        ? 'On Track'
                        : s.status === 'behind'
                          ? 'Behind'
                          : 'Failing'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => openMessageModal(s)}
                      className="text-xs text-primary hover:underline"
                    >
                      Message
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {sortedStudents.length === 0 && (
            <div className="p-6 text-center text-gray-500 dark:text-gray-400 text-sm">
              No students match the current filter.
            </div>
          )}
        </div>
      )}

      {/* Completion Matrix Tab */}
      {tab === 'matrix' && matrixData && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow dark:shadow-gray-900/50 border border-gray-200 dark:border-gray-700 overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase sticky left-0 bg-gray-50 dark:bg-gray-900 z-10">
                  Student
                </th>
                {matrixData.assignments.map((a) => (
                  <th
                    key={a.id}
                    className="px-1 py-2 text-center text-[10px] font-medium text-gray-500 dark:text-gray-400 uppercase min-w-[40px]"
                    title={a.name}
                  >
                    {a.module_number ? `M${a.module_number}` : ''}{' '}
                    {a.assignment_type
                      ? a.assignment_type.charAt(0).toUpperCase()
                      : '?'}
                  </th>
                ))}
                <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  Done
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {sortedStudents.map((s) => (
                <tr key={s.student_id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                  <td className="px-3 py-2 text-sm font-medium text-gray-900 dark:text-gray-100 whitespace-nowrap sticky left-0 bg-white dark:bg-gray-800 z-10">
                    <span className={`inline-block w-2 h-2 rounded-full mr-2 ${STATUS_DOT[s.status]}`} />
                    {s.name}
                  </td>
                  {matrixData.assignments.map((a) => {
                    const cell = s.cells[String(a.id)]
                    const submitted = cell?.submitted
                    return (
                      <td
                        key={a.id}
                        className="px-1 py-2 text-center"
                        title={`${a.name}: ${submitted ? 'Submitted' : 'Not submitted'}`}
                      >
                        <div
                          className={`w-6 h-6 mx-auto rounded ${
                            submitted
                              ? 'bg-green-400'
                              : cell?.excused
                                ? 'bg-blue-200 dark:bg-blue-700'
                                : 'bg-red-200 dark:bg-red-700'
                          }`}
                        />
                      </td>
                    )
                  })}
                  <td className="px-3 py-2 text-center text-sm font-medium text-gray-700 dark:text-gray-300">
                    {s.modules_completed}/{s.total_modules || s.modules_needed}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Quick Message Modal */}
      {messageModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setMessageModal(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl dark:shadow-gray-900/50 w-full max-w-lg mx-4 p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Message {messageModal.name}</h3>
              <button onClick={() => setMessageModal(null)} className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 text-xl">&times;</button>
            </div>

            <select
              value={modalTemplateId || ''}
              onChange={(e) => handleModalPreview(e.target.value)}
              className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-2 text-sm mb-4 dark:bg-gray-700 dark:text-gray-300"
            >
              <option value="">Select template...</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>

            {modalPreview && (
              <div className="border dark:border-gray-600 rounded-md p-4 mb-4 bg-gray-50 dark:bg-gray-900">
                <p className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-2">{modalPreview.subject}</p>
                <pre className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap font-sans">{modalPreview.body}</pre>
              </div>
            )}

            {modalResult && (
              <div className={`mb-4 p-3 rounded text-sm ${modalResult.error ? 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400' : 'bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400'}`}>
                {modalResult.error || `Sent: ${modalResult.sent} | Failed: ${modalResult.failed}`}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button onClick={() => setMessageModal(null)} className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200">Cancel</button>
              <button
                onClick={handleModalSend}
                disabled={!modalPreview || modalSending}
                className="px-4 py-2 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90 disabled:opacity-50"
              >
                {modalSending ? 'Sending...' : 'Send'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
