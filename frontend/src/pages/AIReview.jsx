import { useState, useEffect, useMemo, useCallback } from 'react'
import { useApp } from '../components/AppContext'

const STATUS_BADGE = {
  none: { label: 'Ready', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300' },
  evaluated: { label: 'AI Review', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' },
  approved: { label: 'Approved', cls: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300' },
  posted: { label: 'Posted', cls: 'bg-green-600 text-white' },
}

export default function AIReview() {
  const { courses, addToast } = useApp()
  const [selectedCourseId, setSelectedCourseId] = useState(null)
  const [moduleGroups, setModuleGroups] = useState([])
  const [selectedAssignment, setSelectedAssignment] = useState(null)
  const [submissions, setSubmissions] = useState([])
  const [assignmentName, setAssignmentName] = useState('')
  const [rubricCriteria, setRubricCriteria] = useState('')
  const [rubricDirty, setRubricDirty] = useState(false)
  const [rubricOpen, setRubricOpen] = useState(false)
  const [loadingAssignments, setLoadingAssignments] = useState(false)
  const [loadingSubmissions, setLoadingSubmissions] = useState(false)

  // Queue & workspace
  const [activeSubId, setActiveSubId] = useState(null)
  const [evaluation, setEvaluation] = useState(null)
  const [editedComment, setEditedComment] = useState('')
  const [commentModified, setCommentModified] = useState(false)
  const [piiData, setPiiData] = useState(null)
  const [showPII, setShowPII] = useState(false)
  const [showAnonymized, setShowAnonymized] = useState(false)
  const [showNames, setShowNames] = useState(false)
  const [approving, setApproving] = useState(false)

  // Batch
  const [selectedSubs, setSelectedSubs] = useState([])
  const [batchEvaluating, setBatchEvaluating] = useState(false)
  const [batchProgress, setBatchProgress] = useState(0)
  const [batchTotal, setBatchTotal] = useState(0)

  // Batch post
  const [batchPosting, setBatchPosting] = useState(false)
  const [postProgress, setPostProgress] = useState(0)

  // Filter
  const [filter, setFilter] = useState('all')

  // Course auto-select
  useEffect(() => {
    if (courses.length > 0) {
      if (!selectedCourseId || !courses.find((c) => c.id === selectedCourseId)) {
        setSelectedCourseId(courses[0].id)
      }
    } else {
      setSelectedCourseId(null)
      setModuleGroups([])
    }
  }, [courses])

  // Fetch assignments when course changes
  useEffect(() => {
    if (!selectedCourseId) return
    setLoadingAssignments(true)
    setSelectedAssignment(null)
    setSubmissions([])
    resetWorkspace()
    fetch(`/api/courses/${selectedCourseId}/assignments-with-submissions`)
      .then((r) => r.json())
      .then((data) => { setModuleGroups(data); setLoadingAssignments(false) })
      .catch(() => setLoadingAssignments(false))
  }, [selectedCourseId])

  // Fetch submissions when assignment changes
  const fetchSubmissions = useCallback(() => {
    if (!selectedAssignment) return
    setLoadingSubmissions(true)
    fetch(`/api/assignments/${selectedAssignment}/submissions`)
      .then((r) => r.json())
      .then((data) => {
        setSubmissions(data.submissions || [])
        setAssignmentName(data.assignment_name || '')
        setRubricCriteria(data.rubric_criteria || '')
        setRubricDirty(false)
        setLoadingSubmissions(false)
      })
      .catch(() => setLoadingSubmissions(false))
  }, [selectedAssignment])

  useEffect(() => {
    if (!selectedAssignment) return
    resetWorkspace()
    setSelectedSubs([])
    setFilter('all')
    fetchSubmissions()
  }, [selectedAssignment])

  function resetWorkspace() {
    setActiveSubId(null)
    setEvaluation(null)
    setEditedComment('')
    setCommentModified(false)
    setPiiData(null)
    setShowPII(false)
    setShowAnonymized(false)
  }

  // Derived counts
  const counts = useMemo(() => {
    const c = { all: 0, pending: 0, reviewed: 0, approved: 0 }
    for (const s of submissions) {
      c.all++
      const st = s.evaluation_status || 'none'
      if (st === 'none') c.pending++
      else if (st === 'evaluated') c.reviewed++
      else if (st === 'approved' || st === 'posted') c.approved++
    }
    return c
  }, [submissions])

  const filteredSubs = useMemo(() => {
    if (filter === 'all') return submissions
    if (filter === 'pending') return submissions.filter((s) => !s.evaluation_status || s.evaluation_status === 'none')
    if (filter === 'reviewed') return submissions.filter((s) => s.evaluation_status === 'evaluated')
    if (filter === 'approved') return submissions.filter((s) => s.evaluation_status === 'approved' || s.evaluation_status === 'posted')
    return submissions
  }, [submissions, filter])

  // Review queue: submissions with evaluations needing review
  const reviewQueue = useMemo(() =>
    submissions.filter((s) => s.evaluation_status === 'evaluated').map((s) => s.id),
    [submissions]
  )

  const reviewIndex = activeSubId ? reviewQueue.indexOf(activeSubId) : -1
  const activeSub = submissions.find((s) => s.id === activeSubId)

  // Navigate review queue
  const goToReview = (subId) => {
    setActiveSubId(subId)
    setEvaluation(null)
    setEditedComment('')
    setCommentModified(false)
    setPiiData(null)
    setShowPII(false)
    setShowAnonymized(false)

    const sub = submissions.find((s) => s.id === subId)
    if (sub?.evaluation_id) {
      fetch(`/api/ai/evaluations/${sub.evaluation_id}`)
        .then((r) => r.json())
        .then((ev) => {
          setEvaluation(ev)
          setEditedComment(ev.ai_comment_draft || ev.ai_feedback || '')
        })
        .catch(() => {})
    }
  }

  const goNext = () => {
    if (reviewIndex < reviewQueue.length - 1) {
      goToReview(reviewQueue[reviewIndex + 1])
    } else if (reviewQueue.length > 0) {
      // Wrapped around or at end — check if there are still items
      const remaining = submissions.filter((s) => s.evaluation_status === 'evaluated')
      if (remaining.length > 0) goToReview(remaining[0].id)
      else setActiveSubId(null) // All reviewed
    }
  }

  const goPrev = () => {
    if (reviewIndex > 0) goToReview(reviewQueue[reviewIndex - 1])
  }

  // Rubric save
  const handleSaveRubric = async () => {
    try {
      await fetch(`/api/assignments/${selectedAssignment}/rubric`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rubric_criteria: rubricCriteria }),
      })
      setRubricDirty(false)
      addToast('Rubric saved')
    } catch { addToast('Failed to save rubric', 'error') }
  }

  // Single evaluate
  const handleEvaluate = async (subId) => {
    try {
      const res = await fetch('/api/ai/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submission_id: subId, rubric_criteria: rubricCriteria || null }),
      })
      const data = await res.json()
      if (res.ok) {
        // Update submission in local state
        setSubmissions((prev) => prev.map((s) =>
          s.id === subId ? { ...s, evaluation_status: 'evaluated', evaluation_id: data.id, ai_score: data.ai_score } : s
        ))
        // If this is the active submission, load the evaluation
        if (activeSubId === subId || !activeSubId) {
          setActiveSubId(subId)
          setPiiData({
            original_text: data.original_text,
            anonymized_text: data.anonymized_text,
            replacements: data.replacements || [],
            prompt_sent: data.prompt_sent,
          })
          const evRes = await fetch(`/api/ai/evaluations/${data.id}`)
          const ev = await evRes.json()
          setEvaluation(ev)
          setEditedComment(ev.ai_comment_draft || ev.ai_feedback || '')
          setCommentModified(false)
        }
        return true
      }
    } catch { /* continue */ }
    return false
  }

  // Batch evaluate
  const handleBatchEvaluate = async () => {
    if (selectedSubs.length === 0) return
    setBatchEvaluating(true)
    setBatchProgress(0)
    setBatchTotal(selectedSubs.length)
    const subsToEval = [...selectedSubs]
    let completed = 0
    let succeeded = 0
    let lastError = ''

    for (const subId of subsToEval) {
      try {
        const res = await fetch('/api/ai/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ submission_id: subId, rubric_criteria: rubricCriteria || null }),
        })
        const data = await res.json()
        if (res.ok) {
          succeeded++
          setSubmissions((prev) => prev.map((s) =>
            s.id === subId ? { ...s, evaluation_status: 'evaluated', evaluation_id: data.id, ai_score: data.ai_score } : s
          ))
        } else {
          lastError = data.detail || 'Unknown error'
        }
      } catch (e) { lastError = e.message || 'Network error' }
      completed++
      setBatchProgress(completed)
    }

    setBatchEvaluating(false)
    setSelectedSubs([])
    if (succeeded > 0) {
      setFilter('reviewed')
      addToast(`Evaluated ${succeeded}/${subsToEval.length} submissions`)
    } else {
      addToast(`Evaluation failed: ${lastError}`, 'error')
    }

    // Refetch submissions from backend to get authoritative evaluation status
    if (selectedAssignment) {
      try {
        const res = await fetch(`/api/assignments/${selectedAssignment}/submissions`)
        const data = await res.json()
        const freshSubs = data.submissions || []
        setSubmissions(freshSubs)
        // Auto-open first evaluated submission
        const firstEvaluated = freshSubs.find((s) => s.evaluation_status === 'evaluated')
        if (firstEvaluated) {
          goToReview(firstEvaluated.id)
        }
      } catch { /* fallback: state patches from loop should still be present */ }
    }
  }

  // Approve
  const handleApprove = async () => {
    if (!evaluation) return
    setApproving(true)
    try {
      const res = await fetch(`/api/ai/evaluations/${evaluation.id}/approve`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          final_comment: editedComment,
          human_edited_comment: commentModified ? editedComment : null,
        }),
      })
      if (res.ok) {
        setSubmissions((prev) => prev.map((s) =>
          s.id === activeSubId ? { ...s, evaluation_status: 'approved', human_approved: true } : s
        ))
        addToast('Approved')
        // Auto-advance to next pending review
        goNext()
      }
    } catch { addToast('Approval failed', 'error') }
    setApproving(false)
  }

  // Batch post to Canvas
  const handleBatchPost = async () => {
    const approvedIds = submissions
      .filter((s) => s.evaluation_status === 'approved' && s.evaluation_id)
      .map((s) => s.evaluation_id)
    if (approvedIds.length === 0) return

    setBatchPosting(true)
    setPostProgress(0)
    try {
      const res = await fetch('/api/ai/evaluations/batch-apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ evaluation_ids: approvedIds }),
      })
      const data = await res.json()
      if (res.ok) {
        // Update all posted submissions
        const postedIds = new Set(data.results?.filter((r) => r.success).map((r) => r.evaluation_id) || [])
        setSubmissions((prev) => prev.map((s) =>
          s.evaluation_id && postedIds.has(s.evaluation_id)
            ? { ...s, evaluation_status: 'posted' }
            : s
        ))
        addToast(`Posted ${data.posted}/${data.total} to Canvas`)
      }
    } catch { addToast('Batch post failed', 'error') }
    setBatchPosting(false)
  }

  // Selection helpers
  const toggleSub = (id) => setSelectedSubs((prev) =>
    prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
  )
  const toggleSelectAll = () => {
    const ids = filteredSubs.map((s) => s.id)
    setSelectedSubs((prev) => prev.length === ids.length ? [] : ids)
  }

  // PII warnings
  const piiWarnings = piiData?.anonymized_text
    ? (() => {
        const m = piiData.anonymized_text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g)
        return m ? [`${m.length} email pattern(s) remain`] : []
      })()
    : []

  // Workspace state
  const allReviewed = counts.reviewed === 0 && counts.approved > 0
  const approvedCount = submissions.filter((s) => s.evaluation_status === 'approved').length

  return (
    <div className="flex gap-0 h-[calc(100vh-5rem)]">
      {/* LEFT COLUMN */}
      <div className="w-80 flex-shrink-0 flex flex-col border-r border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
        {/* Course selector */}
        <div className="p-3 border-b border-gray-200 dark:border-gray-700">
          <select
            value={selectedCourseId || ''}
            onChange={(e) => setSelectedCourseId(Number(e.target.value))}
            className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-2 py-1.5 text-sm dark:bg-gray-700 dark:text-gray-300"
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>{c.course_code}</option>
            ))}
          </select>
        </div>

        {/* Assignment picker */}
        <div className="border-b border-gray-200 dark:border-gray-700 max-h-60 overflow-y-auto">
          <div className="px-3 py-2 bg-gray-50 dark:bg-gray-900 border-b dark:border-gray-700">
            <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Assignments</span>
          </div>
          {loadingAssignments ? (
            <p className="px-3 py-2 text-xs text-gray-400 dark:text-gray-500">Loading...</p>
          ) : moduleGroups.length === 0 ? (
            <p className="px-3 py-2 text-xs text-gray-400 dark:text-gray-500">No assignments found.</p>
          ) : (
            moduleGroups.map((group) => (
              <div key={group.module_number}>
                <div className="px-3 py-1.5 bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700">
                  <span className="text-[10px] font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-wide">
                    {group.module_number ? `Module ${group.module_number}` : 'Unassigned'}
                  </span>
                </div>
                {group.assignments.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => setSelectedAssignment(a.id)}
                    className={`w-full text-left px-3 py-2 border-b border-gray-100 dark:border-gray-700 text-xs hover:bg-blue-50 dark:hover:bg-blue-900/30 ${
                      selectedAssignment === a.id ? 'bg-blue-50 dark:bg-blue-900/30 border-l-4 border-l-primary' : ''
                    }`}
                  >
                    <span className="font-medium text-gray-900 dark:text-gray-100 truncate block">{a.name}</span>
                    <span className="text-gray-400 dark:text-gray-500">{a.submission_count} submissions</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>

        {/* Rubric (collapsed) */}
        {selectedAssignment && (
          <div className="border-b border-gray-200 dark:border-gray-700">
            <button
              onClick={() => setRubricOpen(!rubricOpen)}
              className="w-full px-3 py-2 flex items-center justify-between text-xs hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              <span className="font-semibold text-gray-600 dark:text-gray-400">
                Rubric criteria {rubricDirty && <span className="text-amber-500 ml-1">*</span>}
              </span>
              <span className="text-gray-400 dark:text-gray-500">{rubricOpen ? '▾' : '▸'}</span>
            </button>
            {rubricOpen && (
              <div className="px-3 pb-3">
                <textarea
                  value={rubricCriteria}
                  onChange={(e) => { setRubricCriteria(e.target.value); setRubricDirty(true) }}
                  rows={3}
                  placeholder="e.g., Evaluate for intercultural awareness, empathy, and multiple cultural perspectives..."
                  className="w-full border border-gray-300 dark:border-gray-600 rounded px-2 py-1.5 text-xs dark:bg-gray-700 dark:text-gray-300"
                />
                {rubricDirty && (
                  <button onClick={handleSaveRubric}
                    className="mt-1 px-2 py-1 bg-primary text-white rounded text-xs hover:bg-primary/90">
                    Save
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Submission queue */}
        {selectedAssignment && (
          <div className="flex-1 flex flex-col min-h-0">
            {/* Filter tabs */}
            <div className="px-3 py-2 bg-gray-50 dark:bg-gray-900 border-b dark:border-gray-700 flex gap-1 flex-wrap">
              {[
                { key: 'all', label: 'All', count: counts.all },
                { key: 'pending', label: 'Pending', count: counts.pending },
                { key: 'reviewed', label: 'Review', count: counts.reviewed },
                { key: 'approved', label: 'Done', count: counts.approved },
              ].map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                    filter === f.key
                      ? 'bg-primary text-white'
                      : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-400 border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700'
                  }`}
                >
                  {f.label} ({f.count})
                </button>
              ))}
            </div>

            {/* Batch actions */}
            <div className="px-3 py-1.5 border-b dark:border-gray-700 flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[10px] text-gray-500 dark:text-gray-400">
                <input
                  type="checkbox"
                  checked={selectedSubs.length > 0 && selectedSubs.length === filteredSubs.length}
                  onChange={toggleSelectAll}
                  className="rounded"
                />
                {selectedSubs.length > 0 ? `${selectedSubs.length} selected` : 'Select all'}
              </label>
              {selectedSubs.length > 0 && !batchEvaluating && (
                <button onClick={handleBatchEvaluate}
                  className="px-2 py-0.5 bg-primary text-white rounded text-[10px] font-medium hover:bg-primary/90">
                  Evaluate {selectedSubs.length}
                </button>
              )}
              {batchEvaluating && (
                <span className="text-[10px] text-primary font-medium">
                  {batchProgress}/{batchTotal}...
                </span>
              )}
            </div>

            {/* Show names toggle */}
            <div className="px-3 py-1 border-b dark:border-gray-700 flex items-center justify-end">
              <label className="flex items-center gap-1 text-[10px] text-gray-400 dark:text-gray-500 cursor-pointer">
                <input type="checkbox" checked={showNames} onChange={() => setShowNames(!showNames)} className="rounded" />
                Show names
              </label>
            </div>

            {/* Submission list */}
            <div className="flex-1 overflow-y-auto">
              {loadingSubmissions ? (
                <p className="px-3 py-3 text-xs text-gray-400 dark:text-gray-500">Loading...</p>
              ) : filteredSubs.length === 0 ? (
                <p className="px-3 py-3 text-xs text-gray-400 dark:text-gray-500">No submissions match this filter.</p>
              ) : (
                filteredSubs.map((sub, idx) => {
                  const status = STATUS_BADGE[sub.evaluation_status || 'none'] || STATUS_BADGE.none
                  const isActive = activeSubId === sub.id
                  return (
                    <div
                      key={sub.id}
                      onClick={() => {
                        if (sub.evaluation_status === 'evaluated' || sub.evaluation_status === 'approved') {
                          goToReview(sub.id)
                        }
                      }}
                      className={`px-3 py-2 border-b border-gray-100 dark:border-gray-700 flex items-center gap-2 text-xs ${
                        isActive ? 'bg-blue-50 dark:bg-blue-900/30 border-l-4 border-l-primary' : ''
                      } ${sub.evaluation_status === 'evaluated' || sub.evaluation_status === 'approved' ? 'cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedSubs.includes(sub.id)}
                        onChange={(e) => { e.stopPropagation(); toggleSub(sub.id) }}
                        className="rounded flex-shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <span className="font-medium text-gray-900 dark:text-gray-100 truncate block">
                          {showNames ? sub.student_name : `Student ${idx + 1}`}
                        </span>
                      </div>
                      {sub.ai_score != null && (
                        <span className="text-[10px] text-gray-400 dark:text-gray-500">{sub.ai_score}</span>
                      )}
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full whitespace-nowrap ${status.cls}`}>
                        {status.label}
                      </span>
                    </div>
                  )
                })
              )}
            </div>

            {/* Batch post button at bottom of queue */}
            {approvedCount > 0 && (
              <div className="p-3 border-t dark:border-gray-700 bg-gray-50 dark:bg-gray-900">
                <button
                  onClick={handleBatchPost}
                  disabled={batchPosting}
                  className="w-full px-3 py-2 bg-primary text-white rounded text-xs font-medium hover:bg-primary/90 disabled:opacity-50"
                >
                  {batchPosting ? `Posting ${postProgress}...` : `Post ${approvedCount} Approved to Canvas`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* RIGHT COLUMN — Workspace */}
      <div className="flex-1 flex flex-col min-w-0 bg-gray-50 dark:bg-gray-900">
        {/* Empty state */}
        {!selectedAssignment && (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <p className="text-gray-400 dark:text-gray-500 text-sm">Select an assignment to begin.</p>
              <p className="text-gray-300 dark:text-gray-600 text-xs mt-1">Pick an assignment from the left, then evaluate and review submissions.</p>
            </div>
          </div>
        )}

        {/* Batch progress */}
        {selectedAssignment && batchEvaluating && (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center w-80">
              <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">Evaluating submissions...</p>
              <div className="w-full bg-gray-200 dark:bg-gray-600 rounded-full h-2 mb-2">
                <div
                  className="bg-primary h-2 rounded-full transition-all duration-300"
                  style={{ width: `${(batchProgress / batchTotal) * 100}%` }}
                />
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">{batchProgress} of {batchTotal}</p>
            </div>
          </div>
        )}

        {/* All reviewed summary */}
        {selectedAssignment && !batchEvaluating && !activeSubId && allReviewed && (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <p className="text-lg font-medium text-gray-700 dark:text-gray-300 mb-1">All evaluations reviewed</p>
              <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                {approvedCount} approved
                {submissions.filter((s) => s.evaluation_status === 'posted').length > 0 &&
                  `, ${submissions.filter((s) => s.evaluation_status === 'posted').length} posted`}
              </p>
              {approvedCount > 0 && (
                <button
                  onClick={handleBatchPost}
                  disabled={batchPosting}
                  className="px-6 py-2 bg-primary text-white rounded-md text-sm font-medium hover:bg-primary/90 disabled:opacity-50"
                >
                  {batchPosting ? 'Posting...' : `Post ${approvedCount} to Canvas`}
                </button>
              )}
            </div>
          </div>
        )}

        {/* No evaluation selected — prompt */}
        {selectedAssignment && !batchEvaluating && !activeSubId && !allReviewed && (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <p className="text-gray-400 dark:text-gray-500 text-sm">
                {counts.reviewed > 0
                  ? 'Click a submission with "AI Review" status to begin reviewing.'
                  : counts.pending > 0
                    ? 'Select submissions and click "Evaluate" to get AI feedback.'
                    : 'No submissions to evaluate.'}
              </p>
            </div>
          </div>
        )}

        {/* Active evaluation workspace */}
        {selectedAssignment && !batchEvaluating && activeSubId && evaluation && (
          <div className="flex-1 flex flex-col min-h-0">
            {/* Header bar */}
            <div className="px-6 py-3 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {showNames && activeSub ? activeSub.student_name : `Student ${submissions.indexOf(activeSub) + 1}`}
                </span>
                <span className="text-xs text-gray-400 dark:text-gray-500">
                  {assignmentName}
                </span>
                {reviewQueue.length > 0 && reviewIndex >= 0 && (
                  <span className="text-xs text-gray-400 dark:text-gray-500">
                    {reviewIndex + 1} of {reviewQueue.length} pending
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                {evaluation.ai_score != null && (
                  <span className="text-sm font-bold text-primary">AI: {evaluation.ai_score}/100</span>
                )}
                <div className="flex gap-1">
                  <button onClick={goPrev} disabled={reviewIndex <= 0}
                    className="px-2 py-1 border dark:border-gray-600 rounded text-xs text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30">
                    ← Prev
                  </button>
                  <button onClick={goNext} disabled={reviewQueue.length <= 1}
                    className="px-2 py-1 border dark:border-gray-600 rounded text-xs text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-30">
                    Next →
                  </button>
                </div>
              </div>
            </div>

            {/* Workspace body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {/* Anonymized submission (collapsed) */}
              <details open={showAnonymized} onToggle={(e) => setShowAnonymized(e.target.open)}>
                <summary className="text-xs font-medium text-gray-500 dark:text-gray-400 cursor-pointer hover:text-gray-700 dark:hover:text-gray-300">
                  View anonymized submission
                </summary>
                <div className="mt-2 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4 text-sm text-gray-700 dark:text-gray-300 max-h-48 overflow-y-auto whitespace-pre-wrap">
                  {evaluation.anonymized_text || 'No text available'}
                </div>
              </details>

              {/* AI Draft Comment */}
              <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
                    {evaluation.human_approved ? 'Final Comment' : 'AI Draft Comment'}
                  </p>
                  {commentModified && !evaluation.human_approved && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">Modified</span>
                  )}
                </div>
                <textarea
                  value={editedComment}
                  onChange={(e) => {
                    setEditedComment(e.target.value)
                    setCommentModified(e.target.value !== (evaluation.ai_comment_draft || evaluation.ai_feedback || ''))
                  }}
                  disabled={evaluation.human_approved}
                  rows={8}
                  className="w-full border border-gray-300 dark:border-gray-600 rounded-md px-3 py-2 text-sm disabled:bg-gray-50 dark:disabled:bg-gray-900 dark:bg-gray-700 dark:text-gray-300 focus:ring-2 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* PII Audit (toggle) */}
              <div>
                <button
                  onClick={() => setShowPII(!showPII)}
                  className="text-xs text-primary hover:underline font-medium"
                >
                  {showPII ? 'Hide PII audit' : `Show PII audit${piiData?.replacements?.length ? ` (${piiData.replacements.length} replacements)` : ''}`}
                </button>
                {piiWarnings.length > 0 && (
                  <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300">
                    {piiWarnings.join(', ')}
                  </span>
                )}
              </div>

              {showPII && piiData && (
                <div className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                  <div className="grid grid-cols-2 gap-0 border-b dark:border-gray-700">
                    <div className="p-3 bg-red-50 dark:bg-red-900/30 border-r dark:border-gray-700">
                      <p className="text-xs font-semibold text-red-700 dark:text-red-400 mb-2">Original (PII highlighted)</p>
                      <div className="text-xs text-gray-700 dark:text-gray-300 whitespace-pre-wrap max-h-40 overflow-y-auto">
                        {piiData.replacements.length > 0
                          ? highlightPII(piiData.original_text, piiData.replacements)
                          : piiData.original_text || 'Not available'}
                      </div>
                    </div>
                    <div className="p-3 bg-green-50 dark:bg-green-900/30">
                      <p className="text-xs font-semibold text-green-700 dark:text-green-400 mb-2">Anonymized (sent to AI)</p>
                      <div className="text-xs text-gray-700 dark:text-gray-300 whitespace-pre-wrap max-h-40 overflow-y-auto">
                        {piiData.anonymized_text || evaluation.anonymized_text}
                      </div>
                    </div>
                  </div>
                  {piiData.replacements.length > 0 && (
                    <div className="p-3 border-b dark:border-gray-700 bg-gray-50 dark:bg-gray-900">
                      <p className="text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1">Replacements</p>
                      <div className="flex flex-wrap gap-1">
                        {piiData.replacements.map((r, i) => (
                          <span key={i} className="text-[10px] px-2 py-0.5 bg-white dark:bg-gray-800 border dark:border-gray-600 rounded">
                            <span className="text-red-600 dark:text-red-400 line-through">{r.original}</span>
                            {' → '}
                            <span className="text-green-700 dark:text-green-400">{r.replacement}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <details className="p-3">
                    <summary className="text-xs font-semibold text-gray-600 dark:text-gray-400 cursor-pointer hover:text-gray-800 dark:hover:text-gray-200">
                      What was sent to AI
                      {evaluation.model_used && <span className="ml-2 text-gray-400 dark:text-gray-500 font-normal">Model: {evaluation.model_used}</span>}
                    </summary>
                    <pre className="mt-2 text-xs text-gray-600 dark:text-gray-400 whitespace-pre-wrap bg-gray-50 dark:bg-gray-900 rounded p-2 max-h-60 overflow-y-auto">
                      {piiData.prompt_sent || 'Not available'}
                    </pre>
                  </details>
                </div>
              )}
            </div>

            {/* Sticky action bar */}
            <div className="px-6 py-3 bg-white dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 flex items-center gap-3">
              {!evaluation.human_approved ? (
                <>
                  <button onClick={handleApprove} disabled={approving}
                    className="px-5 py-2 bg-green-600 text-white rounded-md text-sm font-medium hover:bg-green-700 disabled:opacity-50">
                    {approving ? 'Approving...' : commentModified ? 'Approve (edited)' : 'Approve'}
                  </button>
                  <button onClick={goNext}
                    className="px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-400 rounded-md text-sm hover:bg-gray-100 dark:hover:bg-gray-700">
                    Skip
                  </button>
                </>
              ) : (
                <span className="text-sm text-green-700 dark:text-green-400 font-medium">Approved ✓</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function highlightPII(text, replacements) {
  if (!text || !replacements?.length) return text
  let result = text
  for (const r of replacements) {
    result = result.replace(
      new RegExp(r.original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
      `<<<PII_START>>>${r.original}<<<PII_END>>>`
    )
  }
  const segments = result.split(/<<<PII_START>>>|<<<PII_END>>>/)
  return segments.map((seg, i) => {
    const isPII = replacements.some((r) => r.original.toLowerCase() === seg.toLowerCase())
    return isPII
      ? <span key={i} className="bg-red-200 dark:bg-red-800 text-red-900 dark:text-red-300 px-0.5 rounded">{seg}</span>
      : <span key={i}>{seg}</span>
  })
}
