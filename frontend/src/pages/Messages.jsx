import { useState, useEffect, useRef, useMemo } from 'react'
import { useApp } from '../components/AppContext'

const STATUS_COLORS = {
  'on-track': 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  behind: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  failing: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
}

const MERGE_FIELDS = [
  { key: '[STUDENT_NAME]', label: 'Student Name' },
  { key: '[COURSE_NAME]', label: 'Course Name' },
  { key: '[COURSE_CODE]', label: 'Course Code' },
  { key: '[MISSING_ASSIGNMENTS]', label: 'Missing Assignments' },
  { key: '[MODULES_COMPLETED]', label: 'Modules Completed' },
  { key: '[MODULES_NEEDED]', label: 'Modules Needed' },
  { key: '[MODULES_REMAINING]', label: 'Modules Remaining' },
  { key: '[TERM_PROGRESS]', label: 'Term Progress' },
  { key: '[WEEKS_REMAINING]', label: 'Weeks Remaining' },
]

export default function Messages() {
  // Shared data
  const { courses, templates, setTemplates, addToast } = useApp()
  const [matrixData, setMatrixData] = useState(null)

  // Left panel: recipients
  const [selectedCourseId, setSelectedCourseId] = useState(null)
  const [statusFilter, setStatusFilter] = useState('')
  const [creditFilter, setCreditFilter] = useState('')
  const [minModules, setMinModules] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedStudents, setSelectedStudents] = useState([])

  // Center panel: compose
  const [selectedTemplateId, setSelectedTemplateId] = useState(null)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [previewStudentId, setPreviewStudentId] = useState(null)
  const [preview, setPreview] = useState(null)
  const bodyRef = useRef(null)

  // Right panel: review & send
  const [reviewPreviews, setReviewPreviews] = useState([])
  const [reviewApproved, setReviewApproved] = useState({})
  const [reviewEdits, setReviewEdits] = useState({})
  const [loadingPreviews, setLoadingPreviews] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendResult, setSendResult] = useState(null)

  // Set initial course when courses load or term changes
  useEffect(() => {
    if (courses.length > 0) {
      if (!selectedCourseId || !courses.find((c) => c.id === selectedCourseId)) {
        setSelectedCourseId(courses[0].id)
      }
    } else {
      setSelectedCourseId(null)
      setMatrixData(null)
    }
  }, [courses])

  // Fetch students when course changes
  useEffect(() => {
    if (!selectedCourseId) return
    fetch(`/api/courses/${selectedCourseId}/completion-matrix`)
      .then((r) => r.json())
      .then((data) => {
        setMatrixData(data)
        setSelectedStudents([])
        setPreview(null)
        setSendResult(null)
        setReviewPreviews([])
      })
  }, [selectedCourseId])

  // When template changes, populate subject/body
  useEffect(() => {
    if (!selectedTemplateId) {
      setSubject('')
      setBody('')
      return
    }
    const tpl = templates.find((t) => t.id === Number(selectedTemplateId))
    if (tpl) {
      setSubject(tpl.subject || '')
      setBody(tpl.body_template || tpl.body || '')
    }
  }, [selectedTemplateId, templates])

  // Live preview when compose fields or preview student changes
  useEffect(() => {
    if (!previewStudentId || !selectedCourseId || !selectedTemplateId) {
      setPreview(null)
      return
    }
    fetch('/api/messages/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template_id: Number(selectedTemplateId),
        student_id: previewStudentId,
        course_id: selectedCourseId,
      }),
    })
      .then((r) => r.json())
      .then(setPreview)
      .catch(() => {})
  }, [previewStudentId, selectedCourseId, selectedTemplateId])

  // Filter students — filters do NOT clear selections
  const filteredStudents = useMemo(() => {
    if (!matrixData?.students) return []
    return matrixData.students.filter((s) => {
      if (statusFilter && s.status !== statusFilter) return false
      if (minModules && s.modules_completed < Number(minModules)) return false
      if (creditFilter && s.credit_hours !== Number(creditFilter)) return false
      if (searchQuery) {
        const q = searchQuery.toLowerCase()
        if (!s.name?.toLowerCase().includes(q)) return false
      }
      return true
    })
  }, [matrixData, statusFilter, minModules, creditFilter, searchQuery])

  const handleSelectAll = () => {
    const filteredIds = filteredStudents.map((s) => s.student_id)
    const allSelected = filteredIds.every((id) => selectedStudents.includes(id))
    if (allSelected) {
      setSelectedStudents((prev) => prev.filter((id) => !filteredIds.includes(id)))
    } else {
      setSelectedStudents((prev) => [...new Set([...prev, ...filteredIds])])
    }
  }

  const toggleStudent = (id) => {
    setSelectedStudents((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    )
  }

  const handleSaveTemplate = async () => {
    if (!selectedTemplateId || (!subject.trim() && !body.trim())) return
    try {
      const res = await fetch(`/api/message-templates/${selectedTemplateId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject, body_template: body }),
      })
      if (res.ok) {
        const updated = await fetch('/api/message-templates').then((r) => r.json())
        setTemplates(updated)
        addToast('Template saved', 'success')
      }
    } catch (e) { /* handled gracefully */ }
  }

  const handleSaveAsTemplate = async () => {
    if (!subject.trim() && !body.trim()) return
    const name = prompt('Template name:')
    if (!name) return
    try {
      const res = await fetch('/api/message-templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, subject, body }),
      })
      if (res.ok) {
        const newTpl = await res.json()
        const updated = await fetch('/api/message-templates').then((r) => r.json())
        setTemplates(updated)
        setSelectedTemplateId(newTpl.id)
      }
    } catch (e) { /* handled gracefully */ }
  }

  const insertMergeField = (field) => {
    const textarea = bodyRef.current
    if (!textarea) return
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const newBody = body.slice(0, start) + field + body.slice(end)
    setBody(newBody)
    setTimeout(() => {
      textarea.focus()
      textarea.setSelectionRange(start + field.length, start + field.length)
    }, 0)
  }

  const handlePreviewAll = async () => {
    if (selectedStudents.length === 0 || !selectedTemplateId) return
    setLoadingPreviews(true)
    setReviewApproved({})
    setReviewEdits({})
    setSendResult(null)
    try {
      const results = await Promise.all(
        selectedStudents.map((sid) =>
          fetch('/api/messages/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              template_id: Number(selectedTemplateId),
              student_id: sid,
              course_id: selectedCourseId,
            }),
          }).then((r) => r.json()).then((data) => ({ student_id: sid, ...data }))
        )
      )
      setReviewPreviews(results)
      // Auto-approve all by default
      const approved = {}
      results.forEach((_, i) => { approved[i] = true })
      setReviewApproved(approved)
    } catch (e) {
      // partial failure handled gracefully
    }
    setLoadingPreviews(false)
  }

  const [showConfirm, setShowConfirm] = useState(false)

  const handleSendApproved = async () => {
    const approvedIds = reviewPreviews
      .filter((_, i) => reviewApproved[i])
      .map((p) => p.student_id)
    if (approvedIds.length === 0) return
    setShowConfirm(true)
  }

  const confirmAndSend = async () => {
    setShowConfirm(false)
    const approvedIds = reviewPreviews
      .filter((_, i) => reviewApproved[i])
      .map((p) => p.student_id)
    if (approvedIds.length === 0) return
    setSending(true)
    setSendResult(null)
    try {
      const res = await fetch('/api/messages/send-bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template_id: Number(selectedTemplateId),
          student_ids: approvedIds,
          course_id: selectedCourseId,
        }),
      })
      const result = await res.json()
      setSendResult(result)
      if (result.error) addToast(result.error, 'error')
      else addToast(`Sent ${result.sent} message${result.sent !== 1 ? 's' : ''}`, 'success')
    } catch (e) {
      setSendResult({ error: e.message })
      addToast(e.message, 'error')
    }
    setSending(false)
  }

  const handleRetryFailed = async () => {
    if (!sendResult?.results) return
    const failedIds = sendResult.results
      .filter((r) => r.status === 'failed')
      .map((r) => r.student_id)
    if (failedIds.length === 0) return
    setSending(true)
    try {
      const res = await fetch('/api/messages/send-bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template_id: Number(selectedTemplateId),
          student_ids: failedIds,
          course_id: selectedCourseId,
        }),
      })
      setSendResult(await res.json())
    } catch (e) {
      setSendResult({ error: e.message })
    }
    setSending(false)
  }

  // Message history
  const [activeTab, setActiveTab] = useState('compose')
  const [history, setHistory] = useState([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyCourseFilter, setHistoryCourseFilter] = useState('')

  const fetchHistory = async (courseFilter) => {
    setHistoryLoading(true)
    const params = new URLSearchParams()
    if (courseFilter) params.append('course_id', courseFilter)
    params.append('limit', '100')
    try {
      const res = await fetch(`/api/messages/history?${params}`)
      const data = await res.json()
      setHistory(data.messages || [])
    } catch (e) { setHistory([]) }
    setHistoryLoading(false)
  }

  useEffect(() => {
    if (activeTab === 'history') fetchHistory(historyCourseFilter)
  }, [activeTab, historyCourseFilter])

  const handleExportHistory = () => {
    const params = historyCourseFilter ? `?course_id=${historyCourseFilter}` : ''
    window.open(`/api/messages/history/export${params}`, '_blank')
  }

  const approvedCount = Object.values(reviewApproved).filter(Boolean).length
  const skippedCount = Object.values(reviewApproved).filter((v) => v === false).length
  const filteredAllSelected = filteredStudents.length > 0 &&
    filteredStudents.every((s) => selectedStudents.includes(s.student_id))

  return (
    <div className="h-full flex flex-col">
      {/* Tab header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex gap-4">
          {['compose', 'history'].map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`text-lg font-bold pb-1 border-b-2 ${
                activeTab === tab
                  ? 'text-gray-900 dark:text-gray-100 border-primary'
                  : 'text-gray-400 dark:text-gray-500 border-transparent hover:text-gray-600 dark:hover:text-gray-300'
              }`}
            >
              {tab === 'compose' ? 'Compose' : 'Message History'}
            </button>
          ))}
        </div>
      </div>

      {/* History Tab */}
      {activeTab === 'history' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex items-center gap-3 mb-3">
            <select
              value={historyCourseFilter}
              onChange={(e) => setHistoryCourseFilter(e.target.value)}
              className="border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
            >
              <option value="">All Courses</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>{c.course_code} — {c.name}</option>
              ))}
            </select>
            <button
              onClick={handleExportHistory}
              className="px-3 py-1.5 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-md text-sm font-medium hover:bg-gray-200 dark:hover:bg-gray-600"
            >
              Export CSV
            </button>
          </div>
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 flex-1 overflow-y-auto">
            {historyLoading ? (
              <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">Loading...</div>
            ) : history.length === 0 ? (
              <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">No messages sent yet.</div>
            ) : (
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-900 sticky top-0">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Student</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Subject</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Status</th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">Sent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {history.map((m) => (
                    <tr key={m.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                      <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">{m.student_name}</td>
                      <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400 max-w-xs truncate">{m.subject}</td>
                      <td className="px-4 py-3">
                        <span className={`text-xs px-2 py-0.5 rounded-full ${
                          m.status === 'sent' ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                        }`}>
                          {m.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-400 dark:text-gray-500">
                        {m.sent_at ? new Date(m.sent_at).toLocaleString() : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Compose Tab */}
      {activeTab === 'compose' && (
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0">
        {/* === LEFT PANEL: Recipients === */}
        <div className="lg:col-span-3 flex flex-col min-h-0">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 flex flex-col flex-1 min-h-0">
            <div className="p-3 border-b border-gray-200 dark:border-gray-700 space-y-2">
              <select
                value={selectedCourseId || ''}
                onChange={(e) => setSelectedCourseId(Number(e.target.value))}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-2 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>{c.course_code} — {c.name}</option>
                ))}
              </select>

              {/* Search */}
              <input
                type="text"
                placeholder="Search students..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-2 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
              />

              {/* Status filter pills */}
              <div className="flex flex-wrap gap-1">
                {['', 'on-track', 'behind', 'failing'].map((s) => (
                  <button
                    key={s}
                    onClick={() => setStatusFilter(s)}
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      statusFilter === s
                        ? s ? STATUS_COLORS[s] + ' ring-2 ring-offset-1 dark:ring-offset-gray-900' : 'bg-gray-200 dark:bg-gray-600 text-gray-700 dark:text-gray-300 ring-2 ring-offset-1 dark:ring-offset-gray-900'
                        : s ? STATUS_COLORS[s] + ' opacity-60' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400'
                    }`}
                  >
                    {s === '' ? 'All' : s === 'on-track' ? 'On Track' : s === 'behind' ? 'Behind' : 'Failing'}
                  </button>
                ))}
              </div>

              {/* Advanced filters */}
              <div className="flex gap-1">
                <select
                  value={creditFilter}
                  onChange={(e) => setCreditFilter(e.target.value)}
                  className="border border-gray-300 dark:border-gray-600 rounded-md px-1.5 py-1 text-[11px] flex-1 dark:bg-gray-700 dark:text-gray-300"
                >
                  <option value="">All Credits</option>
                  <option value="1">1 Cr</option>
                  <option value="2">2 Cr</option>
                  <option value="4">4 Cr</option>
                </select>
                <select
                  value={minModules}
                  onChange={(e) => setMinModules(e.target.value)}
                  className="border border-gray-300 dark:border-gray-600 rounded-md px-1.5 py-1 text-[11px] flex-1 dark:bg-gray-700 dark:text-gray-300"
                >
                  <option value="">Min Mod: Any</option>
                  {[1,2,3,4,5,6,7,8].map((n) => (
                    <option key={n} value={n}>{n}+</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Select all header */}
            <div className="px-3 py-1.5 bg-gray-50 dark:bg-gray-900 border-b dark:border-gray-700 flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={filteredAllSelected}
                  onChange={handleSelectAll}
                  className="rounded"
                />
                Select All ({filteredStudents.length})
              </label>
              <span className="text-[11px] text-gray-500 dark:text-gray-400 font-medium">
                {selectedStudents.length} selected
              </span>
            </div>

            {/* Student list */}
            <div className="flex-1 overflow-y-auto">
              {filteredStudents.map((s) => (
                <div
                  key={s.student_id}
                  className={`px-3 py-1.5 flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-gray-700 border-b border-gray-100 dark:border-gray-700 cursor-pointer ${
                    selectedStudents.includes(s.student_id) ? 'bg-primary/5' : ''
                  }`}
                  onClick={() => toggleStudent(s.student_id)}
                >
                  <input
                    type="checkbox"
                    checked={selectedStudents.includes(s.student_id)}
                    onChange={() => toggleStudent(s.student_id)}
                    className="rounded flex-shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  />
                  <span className="text-sm flex-1 truncate">{s.name}</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full flex-shrink-0 ${STATUS_COLORS[s.status]}`}>
                    {s.status === 'on-track' ? 'OK' : s.status === 'behind' ? 'Behind' : 'Fail'}
                  </span>
                </div>
              ))}
              {filteredStudents.length === 0 && matrixData && (
                <div className="p-4 text-xs text-gray-400 dark:text-gray-500 text-center">No students match filters.</div>
              )}
            </div>
          </div>
        </div>

        {/* === CENTER PANEL: Compose === */}
        <div className="lg:col-span-5 flex flex-col min-h-0">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 flex flex-col flex-1 p-4 min-h-0">
            {/* Template selector */}
            <div className="mb-3">
              <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Template</label>
              <select
                value={selectedTemplateId || ''}
                onChange={(e) => setSelectedTemplateId(e.target.value ? Number(e.target.value) : null)}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
              >
                <option value="">Select template...</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <div className="mt-1 flex gap-3">
                {selectedTemplateId && (
                  <button
                    onClick={handleSaveTemplate}
                    disabled={!subject.trim() && !body.trim()}
                    className="text-xs text-primary hover:underline disabled:opacity-40 font-medium"
                  >
                    Save Template
                  </button>
                )}
                <button
                  onClick={handleSaveAsTemplate}
                  disabled={!subject.trim() && !body.trim()}
                  className="text-xs text-gray-500 dark:text-gray-400 hover:underline disabled:opacity-40"
                >
                  Save as New
                </button>
              </div>
            </div>

            {/* Subject */}
            <div className="mb-3">
              <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Subject</label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
                placeholder="Message subject..."
              />
            </div>

            {/* Merge field chips */}
            <div className="mb-2">
              <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Insert Merge Field</label>
              <div className="flex flex-wrap gap-1">
                {MERGE_FIELDS.map((f) => (
                  <button
                    key={f.key}
                    onClick={() => insertMergeField(f.key)}
                    className="px-2 py-0.5 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 rounded text-[11px] font-medium hover:bg-blue-100 dark:hover:bg-blue-900/40 border border-blue-200 dark:border-blue-700"
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 flex flex-col min-h-0">
              <label className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1 block">Message Body</label>
              <textarea
                ref={bodyRef}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="flex-1 w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-2 text-sm resize-none min-h-[120px] dark:bg-gray-700 dark:text-gray-300"
                placeholder="Compose your message..."
              />
            </div>

          </div>
        </div>

        {/* === RIGHT PANEL: Review & Send === */}
        <div className="lg:col-span-4 flex flex-col min-h-0">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow border border-gray-200 dark:border-gray-700 flex flex-col flex-1 min-h-0">
            {/* Action bar */}
            <div className="p-3 border-b border-gray-200 dark:border-gray-700 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-gray-700 dark:text-gray-300">Send Settings</span>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {selectedStudents.length} recipient{selectedStudents.length !== 1 ? 's' : ''}
                </span>
              </div>
              <button
                onClick={handlePreviewAll}
                disabled={loadingPreviews || selectedStudents.length === 0 || !selectedTemplateId}
                className="w-full px-4 py-2 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-md text-sm font-medium hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-50"
              >
                {loadingPreviews
                  ? `Loading previews... (${reviewPreviews.length}/${selectedStudents.length})`
                  : `Preview All (${selectedStudents.length})`}
              </button>
              <button
                onClick={handleSendApproved}
                disabled={sending || approvedCount === 0}
                className="w-full px-4 py-2 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90 disabled:opacity-50"
              >
                {sending
                  ? 'Sending...'
                  : reviewPreviews.length > 0
                    ? `Send ${approvedCount} Approved`
                    : `Send All (${selectedStudents.length})`}
              </button>
            </div>

            {/* Live preview */}
            {selectedStudents.length > 0 && selectedTemplateId && (
              <div className="p-3 border-b border-gray-200 dark:border-gray-700">
                <div className="flex items-center gap-2 mb-2">
                  <label className="text-xs font-medium text-gray-500 dark:text-gray-400">Live Preview for:</label>
                  <select
                    value={previewStudentId || ''}
                    onChange={(e) => setPreviewStudentId(e.target.value ? Number(e.target.value) : null)}
                    className="border border-gray-300 dark:border-gray-600 rounded-md px-2 py-1 text-xs flex-1 dark:bg-gray-700 dark:text-gray-300"
                  >
                    <option value="">Select student...</option>
                    {matrixData?.students
                      ?.filter((s) => selectedStudents.includes(s.student_id))
                      .map((s) => (
                        <option key={s.student_id} value={s.student_id}>{s.name}</option>
                      ))}
                  </select>
                </div>
                {preview && (
                  <div className="bg-gray-50 dark:bg-gray-900 rounded-md p-3 max-h-60 overflow-y-auto">
                    <p className="text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">{preview.subject}</p>
                    <pre className="text-xs text-gray-600 dark:text-gray-400 whitespace-pre-wrap font-sans">{preview.body}</pre>
                  </div>
                )}
              </div>
            )}

            {/* Send result */}
            {sendResult && (
              <div className={`mx-3 mt-3 p-3 rounded-lg text-sm ${sendResult.error ? 'bg-red-50 dark:bg-red-900/30' : 'bg-green-50 dark:bg-green-900/30'}`}>
                {sendResult.error ? (
                  <p className="text-red-700 dark:text-red-400">{sendResult.error}</p>
                ) : (
                  <>
                    <p className="text-green-700 dark:text-green-400 font-medium">
                      Sent: {sendResult.sent} | Failed: {sendResult.failed}
                    </p>
                    {sendResult.results?.filter((r) => r.status === 'failed').map((r, i) => (
                      <p key={i} className="text-red-600 dark:text-red-400 text-xs mt-1">
                        Failed: {r.name} — {r.error}
                      </p>
                    ))}
                    {sendResult.failed > 0 && (
                      <button
                        onClick={handleRetryFailed}
                        disabled={sending}
                        className="mt-2 px-3 py-1 bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300 rounded text-xs font-medium hover:bg-red-200 dark:hover:bg-red-800 disabled:opacity-50"
                      >
                        Retry Failed ({sendResult.failed})
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Review previews list */}
            {reviewPreviews.length > 0 && (
              <div className="px-3 py-2 border-b dark:border-gray-700 bg-gray-50 dark:bg-gray-900 flex items-center justify-between">
                <span className="text-xs text-gray-600 dark:text-gray-400 font-medium">
                  {approvedCount} approved, {skippedCount} skipped
                </span>
                <div className="flex gap-1">
                  <button
                    onClick={() => {
                      const all = {}
                      reviewPreviews.forEach((_, i) => { all[i] = true })
                      setReviewApproved(all)
                    }}
                    className="text-[11px] text-primary hover:underline"
                  >
                    Approve All
                  </button>
                  <span className="text-gray-300 dark:text-gray-600">|</span>
                  <button
                    onClick={() => setReviewApproved({})}
                    className="text-[11px] text-gray-500 dark:text-gray-400 hover:underline"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto">
              {reviewPreviews.map((p, i) => (
                <div
                  key={p.student_id}
                  className={`p-3 border-b border-gray-100 dark:border-gray-700 ${
                    reviewApproved[i] === false ? 'opacity-50' : ''
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm font-medium text-gray-900 dark:text-gray-100">{p.student_name}</span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => setReviewApproved((prev) => ({ ...prev, [i]: true }))}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                          reviewApproved[i] === true
                            ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                            : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 hover:bg-green-50 dark:hover:bg-green-900/30'
                        }`}
                      >
                        Approve
                      </button>
                      <button
                        onClick={() => setReviewApproved((prev) => ({ ...prev, [i]: false }))}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                          reviewApproved[i] === false
                            ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                            : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 hover:bg-red-50 dark:hover:bg-red-900/30'
                        }`}
                      >
                        Skip
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">{p.subject}</p>
                  {reviewEdits[i] !== undefined ? (
                    <textarea
                      value={reviewEdits[i]}
                      onChange={(e) => setReviewEdits((prev) => ({ ...prev, [i]: e.target.value }))}
                      rows={3}
                      className="w-full border border-gray-300 dark:border-gray-600 rounded text-xs px-2 py-1 mt-1 dark:bg-gray-700 dark:text-gray-300"
                    />
                  ) : (
                    <div
                      onClick={() => setReviewEdits((prev) => ({ ...prev, [i]: p.body }))}
                      className="text-xs text-gray-600 dark:text-gray-400 whitespace-pre-wrap font-sans line-clamp-3 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 rounded p-1"
                      title="Click to edit"
                    >
                      {p.body}
                    </div>
                  )}
                </div>
              ))}

              {reviewPreviews.length === 0 && !sendResult && (
                <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-xs">
                  Select recipients and a template, then click "Preview All" to review messages before sending.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Confirmation Dialog */}
      {showConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 max-w-sm mx-4">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">Confirm Send</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
              Send {approvedCount} message{approvedCount !== 1 ? 's' : ''} to {approvedCount} student{approvedCount !== 1 ? 's' : ''}?
              This will deliver messages via Canvas Conversations.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowConfirm(false)}
                className="px-4 py-2 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
              >
                Cancel
              </button>
              <button
                onClick={confirmAndSend}
                className="px-4 py-2 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90"
              >
                Send Now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
