import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'

const STATUS_COLORS = {
  'on-track': 'bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-300',
  behind: 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300',
  failing: 'bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-300',
}

export default function StudentDetail() {
  const { studentId } = useParams()
  const navigate = useNavigate()
  const [student, setStudent] = useState(null)
  const [loading, setLoading] = useState(true)
  const [messages, setMessages] = useState([])

  useEffect(() => {
    fetch(`/api/students/${studentId}`)
      .then((r) => r.json())
      .then((data) => {
        setStudent(data)
        setLoading(false)
      })
      .catch(() => setLoading(false))
    fetch(`/api/students/${studentId}/messages`)
      .then((r) => r.json())
      .then(setMessages)
      .catch(() => {})
  }, [studentId])

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
        <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        Loading...
      </div>
    )
  }

  if (!student) {
    return <div className="text-gray-500 dark:text-gray-400">Student not found.</div>
  }

  // Group submissions by module
  const moduleMap = {}
  student.submissions.forEach((s) => {
    const name = s.assignment_name || ''
    const modMatch = name.match(/module\s*(\d+)/i)
    const modNum = modMatch ? parseInt(modMatch[1]) : null
    const key = modNum || 'other'
    if (!moduleMap[key]) moduleMap[key] = []
    moduleMap[key].push(s)
  })

  const sortedModules = Object.keys(moduleMap)
    .sort((a, b) => {
      if (a === 'other') return 1
      if (b === 'other') return -1
      return Number(a) - Number(b)
    })

  return (
    <div>
      <button
        onClick={() => navigate(-1)}
        className="text-sm text-primary hover:underline mb-4 inline-block"
      >
        ← Back to Roster
      </button>

      {/* Student header */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow dark:shadow-gray-900/50 border border-gray-200 dark:border-gray-700 p-6 mb-6">
        <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">{student.name}</h2>
        <div className="flex flex-wrap gap-4 mt-3 text-sm text-gray-600 dark:text-gray-400">
          {student.email && <span>Email: {student.email}</span>}
          {student.enrollments.map((e) => (
            <span key={e.enrollment_id}>
              {e.course_name}
              {e.credit_hours && ` (${e.credit_hours} cr)`}
              {' — '}
              <span className="capitalize">{e.enrollment_status}</span>
            </span>
          ))}
        </div>
      </div>

      {/* Submissions by module */}
      <h3 className="text-lg font-semibold text-gray-700 dark:text-gray-300 mb-3">
        Submissions ({student.submissions.length})
      </h3>

      {sortedModules.length === 0 && (
        <p className="text-gray-500 dark:text-gray-400 text-sm">No submissions found.</p>
      )}

      {/* Message History */}
      {messages.length > 0 && (
        <div className="mb-6">
          <h3 className="text-lg font-semibold text-gray-700 dark:text-gray-300 mb-3">
            Message History ({messages.length})
          </h3>
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow dark:shadow-gray-900/50 border border-gray-200 dark:border-gray-700 divide-y divide-gray-200 dark:divide-gray-700">
            {messages.map((m) => (
              <div key={m.id} className="px-4 py-3">
                <div className="flex items-center justify-between mb-1">
                  <p className="text-sm font-medium text-gray-900 dark:text-gray-100">{m.subject}</p>
                  <div className="flex items-center gap-2">
                    <span className={`text-xs px-2 py-0.5 rounded-full ${
                      m.status === 'sent' ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' : 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                    }`}>
                      {m.status}
                    </span>
                    <span className="text-xs text-gray-400 dark:text-gray-500">
                      {m.sent_at ? new Date(m.sent_at).toLocaleDateString() : ''}
                    </span>
                  </div>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 line-clamp-2">{m.body}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {sortedModules.map((modKey) => {
        const subs = moduleMap[modKey]
        const allSubmitted = subs.every(
          (s) => s.workflow_state !== 'unsubmitted' || s.submitted_at
        )
        return (
          <div key={modKey} className="mb-4">
            <div className="flex items-center gap-2 mb-2">
              <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {modKey === 'other' ? 'Other' : `Module ${modKey}`}
              </h4>
              <span
                className={`text-xs px-2 py-0.5 rounded-full ${
                  allSubmitted
                    ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300'
                    : 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                }`}
              >
                {allSubmitted ? 'Complete' : 'Incomplete'}
              </span>
            </div>
            <div className="bg-white dark:bg-gray-800 rounded-lg shadow dark:shadow-gray-900/50 border border-gray-200 dark:border-gray-700 overflow-hidden">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Assignment
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Status
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Score
                    </th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                      Submitted
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {subs.map((s) => (
                    <tr key={s.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                      <td className="px-4 py-2 text-sm text-gray-900 dark:text-gray-100">
                        {s.assignment_name}
                      </td>
                      <td className="px-4 py-2">
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full ${
                            s.workflow_state === 'graded'
                              ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300'
                              : s.workflow_state === 'submitted'
                                ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                                : s.missing
                                  ? 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                                  : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400'
                          }`}
                        >
                          {s.workflow_state}
                          {s.late && ' (late)'}
                          {s.missing && ' (missing)'}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400">
                        {s.score != null ? s.score : '—'}
                        {s.grade && s.grade !== String(s.score) && ` (${s.grade})`}
                      </td>
                      <td className="px-4 py-2 text-sm text-gray-400 dark:text-gray-500">
                        {s.submitted_at
                          ? new Date(s.submitted_at).toLocaleDateString()
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}
    </div>
  )
}
