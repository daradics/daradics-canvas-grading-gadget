import { useState, useEffect, useCallback, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useApp } from '../components/AppContext'
import ThemeToggle from '../components/ThemeToggle'

const DARK = {
  bg: '#0a0a0f',
  surface: '#14141f',
  panel: '#10101a',
  border: '#2a2a3a',
  borderHover: '#3a3a4a',
  text: '#e0e0e8',
  textMuted: '#b0b0c0',
  textDim: '#6b6b7b',
  accent: '#7c6fe0',
  accentHover: '#6b5fd0',
  green: '#34d399',
  red: '#f87171',
  amber: '#fbbf24',
  inputBg: '#1a1a2a',
  activeRow: '#1a1a2e',
  gradeBgP: '#1a3a2a', gradeBgNP: '#3a1a1a', gradeBgI: '#2a2a1a',
  kbdBg: '#2a2a3a', kbdBorder: '#3a3a4a', kbdText: '#9090a0',
}

const LIGHT = {
  bg: '#f3f4f6',
  surface: '#ffffff',
  panel: '#f9fafb',
  border: '#e5e7eb',
  borderHover: '#d1d5db',
  text: '#111827',
  textMuted: '#4b5563',
  textDim: '#9ca3af',
  accent: '#6366f1',
  accentHover: '#4f46e5',
  green: '#16a34a',
  red: '#dc2626',
  amber: '#d97706',
  inputBg: '#f9fafb',
  activeRow: '#eef2ff',
  gradeBgP: '#dcfce7', gradeBgNP: '#fee2e2', gradeBgI: '#fef9c3',
  kbdBg: '#e5e7eb', kbdBorder: '#d1d5db', kbdText: '#6b7280',
}

export default function SpeedGrader({ embedded = false }) {
  const { courseId: paramCourseId } = useParams()
  const navigate = useNavigate()
  const { allCourses, courses: termCourses, theme } = useApp()
  const courseList = termCourses.length > 0 ? termCourses : allCourses
  const [embeddedCourseId, setEmbeddedCourseId] = useState(() => courseList.length > 0 ? String(courseList[0].id) : null)
  const courseId = embedded ? embeddedCourseId : paramCourseId
  const C = theme === 'dark' ? DARK : LIGHT

  const [course, setCourse] = useState(null)
  const [assignments, setAssignments] = useState([])
  const [currentAssignmentIdx, setCurrentAssignmentIdx] = useState(0)
  const [roster, setRoster] = useState([])
  const [filterUngraded, setFilterUngraded] = useState(false)
  const [currentStudentIdx, setCurrentStudentIdx] = useState(0)
  const [assignmentDesc, setAssignmentDesc] = useState(null)
  const [submission, setSubmission] = useState(null)
  const [grade, setGrade] = useState(null)
  const [comment, setComment] = useState('')
  const [progress, setProgress] = useState({ graded: 0, total: 0 })
  const [instructionsOpen, setInstructionsOpen] = useState(true)
  const [pulseOpen, setPulseOpen] = useState(true)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [pulling, setPulling] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [syncOpen, setSyncOpen] = useState(false)
  const [syncLoading, setSyncLoading] = useState(false)
  const [syncData, setSyncData] = useState(null)
  const [syncActions, setSyncActions] = useState({}) // canvas_user_id → 'push' | 'pull' | 'skip'
  const [applyLoading, setApplyLoading] = useState(false)
  const [applyResult, setApplyResult] = useState(null)
  const [canvasPushStatus, setCanvasPushStatus] = useState(null) // null | 'synced' | 'failed' | 'skipped'
  const [assistSelection, setAssistSelection] = useState('')
  const [assistPrompt, setAssistPrompt] = useState('')
  const [assistLoading, setAssistLoading] = useState(false)
  const [assistUseSelection, setAssistUseSelection] = useState(false)
  const [assistUseAssignment, setAssistUseAssignment] = useState(false)
  const [activeFileIdx, setActiveFileIdx] = useState(0)
  const [docxHtml, setDocxHtml] = useState(null)
  const [docxLoading, setDocxLoading] = useState(false)
  const [pdfText, setPdfText] = useState(null)
  const pulledAssignments = useRef(new Set())

  const commentRef = useRef(null)

  // Init: load course + assignments
  useEffect(() => {
    if (!courseId) return
    fetch(`/api/courses/${courseId}/speedgrader/init`)
      .then(r => r.json())
      .then(data => {
        setCourse(data.course)
        setAssignments(data.assignments || [])
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }, [courseId])

  // Load roster + progress when assignment changes (auto-pull from Canvas on first visit)
  const currentAssignment = assignments[currentAssignmentIdx]

  const currentStudentRef = useRef(null)

  const loadRoster = useCallback(() => {
    if (!currentAssignment) return
    return fetch(`/api/courses/${courseId}/speedgrader/assignment/${currentAssignment.id}`)
      .then(r => r.json())
      .then(data => {
        setRoster(data.roster)
        setProgress(data.progress)
        setAssignmentDesc(data.assignment.description)
        // Stay on the same student when switching assignments
        const prevId = currentStudentRef.current
        if (prevId) {
          const idx = data.roster.findIndex(s => s.canvas_user_id === prevId)
          setCurrentStudentIdx(idx >= 0 ? idx : 0)
        } else {
          setCurrentStudentIdx(0)
        }
      })
  }, [courseId, currentAssignment?.id])

  useEffect(() => {
    if (!currentAssignment) return
    // Auto-pull from Canvas on first visit to this assignment
    if (!pulledAssignments.current.has(currentAssignment.id)) {
      pulledAssignments.current.add(currentAssignment.id)
      setPulling(true)
      fetch(`/api/courses/${courseId}/speedgrader/pull/${currentAssignment.id}`, { method: 'POST' })
        .then(r => r.json())
        .then(() => loadRoster())
        .catch(() => loadRoster())
        .finally(() => setPulling(false))
    } else {
      loadRoster()
    }
  }, [courseId, currentAssignment?.id, loadRoster])

  // Filtered roster: array of { ...student, originalIdx } for index mapping
  const filteredRoster = roster
    .map((s, i) => ({ ...s, originalIdx: i }))
    .filter(s => !filterUngraded || (!s.grade && s.status !== 'no-sub'))

  // Keep refs in sync so auto-save can read current values
  const currentStudent = roster[currentStudentIdx]
  useEffect(() => { currentStudentRef.current = currentStudent?.canvas_user_id || null }, [currentStudent?.canvas_user_id])
  const gradeRef = useRef(grade)
  const commentRef2 = useRef(comment)
  const dirtyRef = useRef(dirty)
  useEffect(() => { gradeRef.current = grade }, [grade])
  useEffect(() => { commentRef2.current = comment }, [comment])
  useEffect(() => { dirtyRef.current = dirty }, [dirty])

  // Fire-and-forget save using current refs — call before navigating away
  const flushSave = useCallback(() => {
    if (!dirtyRef.current || !course || !currentAssignment || !currentStudent) return
    const g = gradeRef.current
    const c = commentRef2.current
    const idx = currentStudentIdx
    dirtyRef.current = false
    setDirty(false)
    fetch('/api/speedgrader/grade', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        canvas_course_id: course.canvas_course_id,
        canvas_assignment_id: currentAssignment.canvas_assignment_id,
        canvas_user_id: currentStudent.canvas_user_id,
        grade: g, comment: c,
      }),
    }).then(res => res.json()).then(data => {
      setRoster(prev => prev.map((r, i) =>
        i === idx ? { ...r, status: g ? 'graded' : r.status, grade: g, has_comment: !!c } : r
      ))
      setCanvasPushStatus(data.canvas || 'skipped')
    }).catch(e => {
      console.error('Auto-save failed:', e)
      setCanvasPushStatus('failed')
    })
  }, [course, currentAssignment, currentStudent, currentStudentIdx])

  // When filtering and current student is no longer in the filtered list, jump to the first filtered student
  // IMPORTANT: must call flushSave() before jumping — applyGrade sets dirty but doesn't save itself
  // NOTE: this effect must live AFTER flushSave is declared to avoid TDZ ReferenceError
  useEffect(() => {
    if (!filterUngraded || filteredRoster.length === 0) return
    const stillVisible = filteredRoster.some(s => s.originalIdx === currentStudentIdx)
    if (!stillVisible) {
      flushSave()
      setCurrentStudentIdx(filteredRoster[0].originalIdx)
    }
  }, [filterUngraded, filteredRoster.length, currentStudentIdx, flushSave])

  // Load submission when student changes
  useEffect(() => {
    if (!currentAssignment || !currentStudent) {
      setSubmission(null)
      setGrade(null)
      setComment('')
      return
    }
    fetch(`/api/speedgrader/submission/${currentAssignment.id}/${currentStudent.student_id}`)
      .then(r => r.json())
      .then(data => {
        setSubmission(data)
        setGrade(data.grade || null)
        setComment(data.comment || '')
        setDirty(false)
        setActiveFileIdx(0)
        setDocxHtml(null)
        setPdfText(null)
      })
  }, [currentAssignment?.id, currentStudent?.student_id])

  // Fetch docx HTML when active file is a Word document
  useEffect(() => {
    const att = submission?.attachments?.[activeFileIdx]
    if (!att?.url) { setDocxHtml(null); return }
    const isDocx = att.content_type?.includes('wordprocessingml') ||
      att.content_type?.includes('msword') ||
      att.filename?.toLowerCase().endsWith('.docx') ||
      att.filename?.toLowerCase().endsWith('.doc')
    if (!isDocx) { setDocxHtml(null); return }
    setDocxLoading(true)
    fetch(`/api/speedgrader/docx-preview?url=${encodeURIComponent(att.url)}`)
      .then(r => r.json())
      .then(data => setDocxHtml(data.html || '<p>Could not convert document.</p>'))
      .catch(() => setDocxHtml(null))
      .finally(() => setDocxLoading(false))
  }, [submission?.attachments, activeFileIdx])

  // Fetch PDF text for Submission Pulse analysis
  useEffect(() => {
    // Skip if we already have body text or docx HTML
    if (submission?.body) { setPdfText(null); return }
    if (docxHtml) { setPdfText(null); return }
    // Find the first PDF attachment
    const pdfAtt = submission?.attachments?.find(a =>
      a.content_type?.includes('pdf') || a.filename?.toLowerCase().endsWith('.pdf')
    )
    if (!pdfAtt?.url) { setPdfText(null); return }
    fetch(`/api/speedgrader/pdf-text?url=${encodeURIComponent(pdfAtt.url)}`)
      .then(r => r.json())
      .then(data => setPdfText(data.text || null))
      .catch(() => setPdfText(null))
  }, [submission?.body, submission?.attachments, docxHtml])

  // Save grade + comment (explicit save button)
  // Read from refs (not closure state) so this works even when called
  // immediately after applyGrade() before React re-renders
  const handleSave = useCallback(async () => {
    if (!course || !currentAssignment || !currentStudent) return
    const g = gradeRef.current
    const c = commentRef2.current
    const idx = currentStudentIdx
    setSaving(true)
    try {
      const res = await fetch('/api/speedgrader/grade', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          canvas_course_id: course.canvas_course_id,
          canvas_assignment_id: currentAssignment.canvas_assignment_id,
          canvas_user_id: currentStudent.canvas_user_id,
          grade: g, comment: c,
        }),
      })
      const data = await res.json()
      setCanvasPushStatus(data.canvas || 'skipped')
      setDirty(false)
      setRoster(prev => prev.map((r, i) =>
        i === idx
          ? { ...r, status: g ? 'graded' : r.status, grade: g, has_comment: !!c }
          : r
      ))
      setProgress(prev => {
        const wasGraded = currentStudent.grade
        const nowGraded = !!g
        const delta = (nowGraded ? 1 : 0) - (wasGraded ? 1 : 0)
        return { ...prev, graded: prev.graded + delta }
      })
    } catch (e) {
      console.error('Save failed:', e)
      setCanvasPushStatus('failed')
    }
    setSaving(false)
  }, [course, currentAssignment, currentStudent, currentStudentIdx])

  // Save and move to next student (respects filter)
  const handleSaveNext = useCallback(async () => {
    await handleSave()
    const curFilterIdx = filteredRoster.findIndex(s => s.originalIdx === currentStudentIdx)
    if (curFilterIdx >= 0 && curFilterIdx < filteredRoster.length - 1) {
      setCurrentStudentIdx(filteredRoster[curFilterIdx + 1].originalIdx)
    }
  }, [handleSave, currentStudentIdx, filteredRoster])

  // Navigation helpers — auto-save before switching
  const selectStudent = useCallback((idx) => {
    if (idx >= 0 && idx < roster.length) {
      flushSave()
      setCurrentStudentIdx(idx)
    }
  }, [roster.length, flushSave])

  const selectAssignment = useCallback((idx) => {
    if (idx >= 0 && idx < assignments.length) {
      flushSave()
      setCurrentAssignmentIdx(idx)
    }
  }, [assignments.length, flushSave])

  // Set grade + immediately update roster badge
  const applyGrade = useCallback((g) => {
    setGrade(g); gradeRef.current = g; setDirty(true); dirtyRef.current = true
    setRoster(prev => prev.map((r, i) =>
      i === currentStudentIdx ? { ...r, grade: g, status: g ? 'graded' : r.status === 'no-sub' ? 'no-sub' : 'submitted' } : r
    ))
  }, [currentStudentIdx])

  // Keyboard navigation
  useEffect(() => {
    const gradeOptions = ['P', 'NP', 'I']

    const handler = (e) => {
      // Don't capture if typing in textarea or select
      if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return

      if (e.key === 'ArrowUp') {
        e.preventDefault()
        const fi = filteredRoster.findIndex(s => s.originalIdx === currentStudentIdx)
        if (fi > 0) selectStudent(filteredRoster[fi - 1].originalIdx)
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        const fi = filteredRoster.findIndex(s => s.originalIdx === currentStudentIdx)
        if (fi >= 0 && fi < filteredRoster.length - 1) selectStudent(filteredRoster[fi + 1].originalIdx)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        selectAssignment(currentAssignmentIdx - 1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        selectAssignment(currentAssignmentIdx + 1)
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault()
        applyGrade('P')
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        applyGrade('NP')
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault()
        applyGrade('I')
      } else if (e.key === 'u' || e.key === 'U') {
        e.preventDefault()
        applyGrade(null)
      } else if (e.key === 'Tab') {
        e.preventDefault()
        const cur = gradeRef.current
        const idx = gradeOptions.indexOf(cur)
        const next = gradeOptions[(idx + 1) % gradeOptions.length]
        applyGrade(next)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        if (!gradeRef.current && currentStudent?.status !== 'no-sub') applyGrade('P')
        handleSaveNext()
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [currentStudentIdx, currentAssignmentIdx, selectStudent, selectAssignment, applyGrade, handleSaveNext, filteredRoster])

  // Open sync modal: fetch compare data from Canvas
  const handleOpenSync = async () => {
    if (!currentAssignment?.id) return
    setSyncOpen(true)
    setSyncLoading(true)
    setSyncData(null)
    setSyncActions({})
    setApplyResult(null)
    try {
      const res = await fetch(`/api/courses/${courseId}/speedgrader/compare/${currentAssignment?.id}`)
      if (!res.ok) throw new Error(await res.text())
      const data = await res.json()
      setSyncData(data)
      // Default actions: local_only→push, canvas_only→pull, conflict→skip (user decides)
      const defaults = {}
      for (const s of data.students) {
        if (s.status === 'local_only') defaults[s.canvas_user_id] = 'push'
        else if (s.status === 'canvas_only') defaults[s.canvas_user_id] = 'pull'
        else defaults[s.canvas_user_id] = 'skip'
      }
      setSyncActions(defaults)
    } catch (e) {
      setSyncData({ error: e.message })
    }
    setSyncLoading(false)
  }

  const handleCloseSync = () => {
    setSyncOpen(false)
    setSyncData(null)
    setSyncActions({})
    setApplyResult(null)
  }

  const handleApplySync = async () => {
    if (!syncData || !currentAssignment?.id) return
    const actions = Object.entries(syncActions)
      .filter(([, dir]) => dir !== 'skip')
      .map(([uid, direction]) => {
        const student = syncData.students.find(s => s.canvas_user_id === Number(uid))
        return {
          canvas_user_id: Number(uid),
          direction,
          grade: direction === 'push' ? student?.local_grade : student?.canvas_grade,
        }
      })
    if (actions.length === 0) { setApplyResult({ message: 'No actions selected.' }); return }
    setApplyLoading(true)
    setApplyResult(null)
    try {
      const res = await fetch(`/api/courses/${courseId}/speedgrader/apply-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignment_id: currentAssignment?.id, actions }),
      })
      if (!res.ok) throw new Error(await res.text())
      const data = await res.json()
      setApplyResult(data)
      loadRoster()
    } catch (e) {
      setApplyResult({ error: e.message })
    }
    setApplyLoading(false)
  }

  // MIV Assist: capture selected text from submission
  const handleSubmissionMouseUp = () => {
    const sel = window.getSelection()
    const text = sel?.toString().trim()
    if (text && text.length > 10) {
      setAssistSelection(text)
      setAssistUseSelection(true)
    }
  }

  // MIV Assist: send prompt + optional context to Claude CLI backend
  const handleAssistSubmit = async () => {
    if (!assistPrompt.trim()) return
    setAssistLoading(true)
    try {
      const res = await fetch('/api/speedgrader/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selected_text: assistUseSelection ? assistSelection : null,
          include_assignment: assistUseAssignment,
          assignment_description: assistUseAssignment ? assignmentDesc : null,
          assignment_name: currentAssignment?.name,
          prompt: assistPrompt,
          canvas_course_id: course?.canvas_course_id,
          canvas_assignment_id: currentAssignment?.canvas_assignment_id,
          canvas_user_id: currentStudent?.canvas_user_id,
        }),
      })
      if (!res.ok) {
        const err = await res.json()
        alert(err.detail || 'MIV assist failed')
      } else {
        const data = await res.json()
        setComment(prev => prev ? prev + '\n\n' + data.draft : data.draft)
        setDirty(true)
        setAssistPrompt('')
      }
    } catch (e) {
      alert('MIV assist failed: ' + e.message)
    }
    setAssistLoading(false)
  }

  if (loading) {
    return (
      <div style={{ background: C.bg, color: C.textDim, height: embedded ? '100%' : '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 8 }}>
        <div>Loading SpeedGrader...</div>
      </div>
    )
  }

  const progressPct = progress.total > 0 ? (progress.graded / progress.total) * 100 : 0

  const handleCourseChange = (e) => {
    if (embedded) {
      setEmbeddedCourseId(e.target.value)
    } else {
      navigate(`/speedgrader/${e.target.value}`)
    }
  }

  return (
    <div style={{ background: C.bg, color: C.text, height: embedded ? '100%' : '100vh', overflow: 'hidden', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif" }}>
      {/* Top bar */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '10px 20px', background: C.surface, borderBottom: `1px solid ${C.border}`, height: 52,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          {!embedded && <button
            onClick={() => navigate('/grading')}
            style={{ background: 'none', border: 'none', color: C.textDim, cursor: 'pointer', fontSize: 14 }}
          >
            &larr; Back
          </button>}
          <select
            value={Number(courseId)}
            onChange={handleCourseChange}
            style={{
              fontSize: 15, fontWeight: 600, color: C.textMuted, margin: 0,
              background: 'transparent', border: 'none', cursor: 'pointer',
              paddingRight: 20, outline: 'none',
            }}
          >
            {courseList.map((c) => (
              <option key={c.id} value={c.id} style={{ background: C.surface, color: C.text }}>
                {c.course_code || c.name}{c.term_name ? ` — ${c.term_name}` : ''}
              </option>
            ))}
          </select>
          <span style={{ fontSize: 15, fontWeight: 600, color: C.textMuted }}>— Local Grader</span>
        </div>
        <div style={{ fontSize: 12, color: C.textDim }}>
          <Kbd C={C}>P</Kbd><Kbd C={C}>N</Kbd><Kbd C={C}>I</Kbd> grade&nbsp;&nbsp;
          <Kbd C={C}>Tab</Kbd> cycle&nbsp;&nbsp;
          <Kbd C={C}>Enter</Kbd> save &amp; next&nbsp;&nbsp;
          <Kbd C={C}>↑</Kbd><Kbd C={C}>↓</Kbd> students&nbsp;&nbsp;
          <Kbd C={C}>←</Kbd><Kbd C={C}>→</Kbd> assignments
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <ThemeToggle />
          <button
            onClick={handleOpenSync}
            disabled={!currentAssignment?.id}
            style={{
              background: C.accent, color: 'white', border: 'none', padding: '6px 14px',
              borderRadius: 6, fontSize: 13, cursor: 'pointer', fontWeight: 500,
              opacity: !currentAssignment?.id ? 0.4 : 1,
            }}
          >
            ⇄ Sync with Canvas
          </button>
        </div>
      </div>

      {/* Main 3-column layout */}
      <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr 300px', height: embedded ? 'calc(100% - 52px)' : 'calc(100vh - 52px)' }}>

        {/* LEFT: Roster panel */}
        <div style={{ background: C.panel, borderRight: `1px solid ${C.border}`, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {/* Assignment selector */}
          <div style={{ padding: 12, borderBottom: `1px solid ${C.border}` }}>
            <label style={{ fontSize: 11, color: C.textDim, textTransform: 'uppercase', letterSpacing: 0.5, display: 'block', marginBottom: 6 }}>
              Assignment
            </label>
            <select
              value={currentAssignmentIdx}
              onChange={e => setCurrentAssignmentIdx(Number(e.target.value))}
              style={{
                width: '100%', background: C.inputBg, color: C.text, border: `1px solid ${C.borderHover}`,
                borderRadius: 4, padding: '6px 8px', fontSize: 13,
              }}
            >
              {assignments.map((a, i) => (
                <option key={a.id} value={i}>{a.name}</option>
              ))}
            </select>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, gap: 6 }}>
              <NavBtn C={C} onClick={() => selectAssignment(currentAssignmentIdx - 1)} disabled={currentAssignmentIdx === 0}>
                &larr; Prev
              </NavBtn>
              <NavBtn C={C} onClick={() => selectAssignment(currentAssignmentIdx + 1)} disabled={currentAssignmentIdx >= assignments.length - 1}>
                Next &rarr;
              </NavBtn>
            </div>
          </div>

          {/* Student list */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px 0' }}>
            {filteredRoster.map((s) => (
              <div
                key={s.student_id}
                onClick={() => selectStudent(s.originalIdx)}
                style={{
                  display: 'flex', alignItems: 'center', padding: '8px 12px', cursor: 'pointer',
                  borderLeft: s.originalIdx === currentStudentIdx ? `3px solid ${C.accent}` : '3px solid transparent',
                  background: s.originalIdx === currentStudentIdx ? C.activeRow : 'transparent',
                  transition: 'background 0.1s',
                }}
                onMouseEnter={e => { if (s.originalIdx !== currentStudentIdx) e.currentTarget.style.background = C.inputBg }}
                onMouseLeave={e => { if (s.originalIdx !== currentStudentIdx) e.currentTarget.style.background = 'transparent' }}
              >
                <span style={{
                  width: 8, height: 8, borderRadius: '50%', marginRight: 10, flexShrink: 0,
                  background: s.grade === 'P' ? C.green : s.grade === 'I' ? C.amber : s.grade === 'NP' ? C.red : s.status === 'no-sub' ? C.red : C.textDim,
                  border: !s.grade && s.status === 'submitted' ? `1px solid ${C.textMuted}` : 'none',
                }} />
                <span style={{ fontSize: 13, flex: 1, color: C.text }}>{s.name}</span>
                {s.grade && (
                  <span style={{
                    fontSize: 11, fontWeight: 600, padding: '1px 6px', borderRadius: 3,
                    background: s.grade === 'P' ? C.gradeBgP : s.grade === 'I' ? C.gradeBgI : C.gradeBgNP,
                    color: s.grade === 'P' ? C.green : s.grade === 'I' ? C.amber : C.red,
                  }}>
                    {s.grade}
                  </span>
                )}
              </div>
            ))}
            {filteredRoster.length === 0 && (
              <div style={{ padding: '20px 12px', color: C.textDim, fontSize: 13 }}>
                {roster.length === 0 ? 'No students enrolled. Sync from Canvas first.' : 'No ungraded students.'}
              </div>
            )}
          </div>

          {/* Filter */}
          <div style={{ padding: '10px 12px', borderTop: `1px solid ${C.border}` }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: C.textMuted, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={filterUngraded}
                onChange={e => {
                  setFilterUngraded(e.target.checked)
                  if (e.target.checked) {
                    // Jump to first ungraded student
                    const first = roster.findIndex(s => !s.grade && s.status !== 'no-sub')
                    if (first >= 0) setCurrentStudentIdx(first)
                  }
                }}
                style={{ accentColor: C.accent }}
              />
              Ungraded only
              {filterUngraded && (
                <span style={{ color: C.textDim, marginLeft: 'auto', fontSize: 11 }}>
                  {filteredRoster.length} / {roster.length}
                </span>
              )}
            </label>
          </div>
        </div>

        {/* CENTER: Reading area */}
        <div style={{ overflowY: 'auto', padding: '24px 32px', display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Assignment instructions (collapsible) */}
          <div>
            <div
              onClick={() => setInstructionsOpen(p => !p)}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', userSelect: 'none' }}
            >
              <h2 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.8, color: C.accent, fontWeight: 600, margin: 0 }}>
                Assignment Instructions
              </h2>
              <span style={{ fontSize: 11, color: C.textDim }}>
                {instructionsOpen ? 'collapse \u25B2' : 'expand \u25BC'}
              </span>
            </div>
            {instructionsOpen && (
              <div style={{
                background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8,
                padding: '16px 20px', fontSize: 14, lineHeight: 1.6, color: C.textMuted,
                maxHeight: 200, overflowY: 'auto', marginTop: 8,
              }}>
                {assignmentDesc ? (
                  <div dangerouslySetInnerHTML={{ __html: assignmentDesc }} />
                ) : (
                  <em>No instructions available for this assignment.</em>
                )}
              </div>
            )}
          </div>

          {/* Submission Pulse — algorithmic coverage analysis */}
          {submission && currentStudent?.status !== 'no-sub' && (
            <SubmissionPulse
              body={submission?.body || docxHtml || pdfText || ''}
              instructions={assignmentDesc || ''}
              open={pulseOpen}
              onToggle={() => setPulseOpen(p => !p)}
              C={C}
            />
          )}

          {/* Student nav bar */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontSize: 15, fontWeight: 500 }}>
              {currentStudent?.display_name || currentStudent?.name || 'Select a student'}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {(() => {
                const fi = filteredRoster.findIndex(s => s.originalIdx === currentStudentIdx)
                return <>
                  <NavBtn C={C} onClick={() => fi > 0 && selectStudent(filteredRoster[fi - 1].originalIdx)} disabled={fi <= 0}>
                    &uarr; Prev
                  </NavBtn>
                  <NavBtn C={C} onClick={() => fi >= 0 && fi < filteredRoster.length - 1 && selectStudent(filteredRoster[fi + 1].originalIdx)} disabled={fi < 0 || fi >= filteredRoster.length - 1}>
                    &darr; Next
                  </NavBtn>
                </>
              })()}
            </div>
          </div>

          {/* Student submission */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <h2 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.8, color: C.accent, fontWeight: 600, margin: 0 }}>
                Student Submission
                {submission?.body && (
                  <span style={{ color: C.textDim, fontWeight: 400, marginLeft: 8, letterSpacing: 0 }}>
                    {submission.body.replace(/<[^>]*>/g, ' ').trim().split(/\s+/).filter(Boolean).length} words
                  </span>
                )}
                {submission?.attachments?.length > 0 && !submission?.body && (
                  <span style={{ color: C.textDim, fontWeight: 400, marginLeft: 8, letterSpacing: 0 }}>
                    {submission.attachments.length} file{submission.attachments.length > 1 ? 's' : ''}
                  </span>
                )}
              </h2>
              {submission?.submitted_at && (
                <span style={{ fontSize: 11, color: C.textDim }}>
                  submitted {new Date(submission.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
              )}
            </div>

            {/* File attachments bar */}
            {submission?.attachments?.length > 0 && (
              <div style={{
                display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center',
              }}>
                {submission.attachments.map((att, i) => (
                  <button
                    key={att.id || i}
                    onClick={() => setActiveFileIdx(i)}
                    style={{
                      background: i === activeFileIdx ? C.activeRow : C.inputBg,
                      border: `1px solid ${i === activeFileIdx ? C.accent : C.borderHover}`,
                      borderRadius: 6, padding: '5px 10px', fontSize: 12, cursor: 'pointer',
                      color: i === activeFileIdx ? C.accent : C.textMuted,
                      display: 'flex', alignItems: 'center', gap: 6,
                    }}
                  >
                    <span>{att.content_type?.includes('pdf') ? '📄' : '📎'}</span>
                    <span>{att.filename}</span>
                    {att.size && <span style={{ color: C.textDim, fontSize: 10 }}>({Math.round(att.size / 1024)}KB)</span>}
                  </button>
                ))}
              </div>
            )}

            {/* Content area: file preview OR text body */}
            {submission?.attachments?.length > 0 && submission.attachments[activeFileIdx]?.url ? (
              <div style={{
                flex: 1, minHeight: 300, background: C.surface, border: `1px solid ${C.border}`,
                borderRadius: 8, overflow: 'hidden', display: 'flex', flexDirection: 'column',
              }}>
                {submission.attachments[activeFileIdx].content_type?.includes('pdf') ? (
                  <iframe
                    src={`/api/speedgrader/file-proxy?url=${encodeURIComponent(submission.attachments[activeFileIdx].url)}`}
                    style={{ flex: 1, border: 'none', background: 'white', minHeight: 400 }}
                    title={submission.attachments[activeFileIdx].filename}
                  />
                ) : submission.attachments[activeFileIdx].content_type?.startsWith('image/') ? (
                  <img
                    src={`/api/speedgrader/file-proxy?url=${encodeURIComponent(submission.attachments[activeFileIdx].url)}`}
                    alt={submission.attachments[activeFileIdx].filename}
                    style={{ maxWidth: '100%', maxHeight: '80vh', objectFit: 'contain', margin: '20px auto' }}
                  />
                ) : docxLoading ? (
                  <div style={{ padding: 40, textAlign: 'center', color: C.textDim }}>
                    Converting document...
                  </div>
                ) : docxHtml ? (
                  <div
                    onMouseUp={handleSubmissionMouseUp}
                    dangerouslySetInnerHTML={{ __html: docxHtml }}
                    style={{
                      flex: 1, padding: '20px 24px', fontSize: 13, lineHeight: 1.5,
                      overflowY: 'auto', background: 'white', color: '#1a1a1a',
                    }}
                  />
                ) : (
                  <div style={{ padding: 40, textAlign: 'center', color: C.textMuted }}>
                    <p style={{ fontSize: 14 }}>{submission.attachments[activeFileIdx].filename}</p>
                    <p style={{ fontSize: 12, color: C.textDim, marginTop: 4 }}>
                      {submission.attachments[activeFileIdx].content_type || 'Unknown type'} — no inline preview available
                    </p>
                    <a
                      href={`/api/speedgrader/file-proxy?url=${encodeURIComponent(submission.attachments[activeFileIdx].url)}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        display: 'inline-block', marginTop: 12, background: C.accent, color: 'white',
                        padding: '8px 16px', borderRadius: 6, fontSize: 13, textDecoration: 'none',
                      }}
                    >
                      Open in new tab
                    </a>
                  </div>
                )}
              </div>
            ) : (
              <div
                onMouseUp={handleSubmissionMouseUp}
                style={{
                  background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8,
                  padding: '20px 24px', fontSize: 14, lineHeight: 1.7, color: C.text,
                  flex: 1, minHeight: 300, overflowY: 'auto',
                }}
              >
                {submission?.body ? (
                  <>
                    <style>{`
                      .disc-original {
                        border-left: 4px solid ${C.green};
                        padding: 12px 16px;
                        margin: 8px 0;
                        border-radius: 4px;
                        background: ${theme === 'dark' ? 'rgba(52,211,153,0.06)' : 'rgba(22,163,74,0.06)'};
                      }
                      .disc-reply {
                        border-left: 4px solid ${C.textDim};
                        padding: 12px 16px;
                        margin: 8px 0 8px 24px;
                        border-radius: 4px;
                        background: ${theme === 'dark' ? 'rgba(107,107,123,0.08)' : 'rgba(156,163,175,0.08)'};
                      }
                      .disc-label {
                        font-size: 11px;
                        font-weight: 600;
                        margin-bottom: 6px;
                        text-transform: uppercase;
                        letter-spacing: 0.5px;
                      }
                      .disc-label-original { color: ${C.green}; }
                      .disc-label-reply { color: ${C.amber}; }
                      .disc-warning {
                        background: ${theme === 'dark' ? '#3a1a1a' : '#fee2e2'};
                        border: 1px solid ${C.red};
                        border-radius: 6px;
                        padding: 10px 14px;
                        margin-bottom: 12px;
                        font-size: 12px;
                        color: ${C.red};
                        font-weight: 600;
                      }
                    `}</style>
                    <div dangerouslySetInnerHTML={{ __html: submission.body }} />
                  </>
                ) : currentStudent?.status === 'no-sub' ? (
                  <div style={{ color: C.textDim, fontStyle: 'italic', textAlign: 'center', padding: '60px 20px' }}>
                    No submission from this student.
                  </div>
                ) : (
                  <div style={{ color: C.textDim, fontStyle: 'italic', textAlign: 'center', padding: '60px 20px' }}>
                    <p>Submission text not loaded.</p>
                    <button
                      onClick={handleOpenSync}
                      style={{
                        marginTop: 12, background: C.inputBg, border: `1px solid ${C.borderHover}`,
                        color: C.accent, borderRadius: 6, padding: '8px 16px', fontSize: 13, cursor: 'pointer',
                      }}
                    >
                      ⇄ Sync with Canvas
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT: Grading panel */}
        <div style={{
          background: C.panel, borderLeft: `1px solid ${C.border}`, padding: '20px 16px',
          display: 'flex', flexDirection: 'column', gap: 20, overflowY: 'auto',
        }}>
          {/* Grade buttons */}
          <div>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.8, color: C.textDim, marginBottom: 8 }}>
              Grade
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <GradeBtn
                label="P"
                selected={grade === 'P'}
                selectedStyle={{ borderColor: C.green, background: C.gradeBgP, color: C.green }}
                onClick={() => applyGrade('P')}
                C={C}
              />
              <GradeBtn
                label="NP"
                selected={grade === 'NP'}
                selectedStyle={{ borderColor: C.red, background: C.gradeBgNP, color: C.red }}
                onClick={() => applyGrade('NP')}
                C={C}
              />
              <GradeBtn
                label="I"
                selected={grade === 'I'}
                selectedStyle={{ borderColor: C.amber, background: C.gradeBgI, color: C.amber }}
                onClick={() => applyGrade('I')}
                C={C}
              />
              <GradeBtn
                label="✕"
                selected={grade === null}
                selectedStyle={{ borderColor: C.textDim, background: C.inputBg, color: C.textMuted }}
                onClick={() => applyGrade(null)}
                C={C}
              />
            </div>
          </div>

          {/* Comment textarea — takes available space */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.8, color: C.textDim, marginBottom: 8 }}>
              Comment to Student
            </div>
            <textarea
              ref={commentRef}
              value={comment}
              onChange={e => { setComment(e.target.value); commentRef2.current = e.target.value; setDirty(true); dirtyRef.current = true }}
              placeholder="Write feedback for this student..."
              style={{
                flex: 1, minHeight: 80, background: C.inputBg, border: `1px solid ${C.borderHover}`,
                borderRadius: 6, padding: 12, color: C.text, fontSize: 13, lineHeight: 1.5,
                resize: 'none', fontFamily: 'inherit', outline: 'none',
              }}
              onFocus={e => e.target.style.borderColor = C.accent}
              onBlur={e => e.target.style.borderColor = C.borderHover}
            />
          </div>

          {/* MIV Assist — takes available space */}
          <div style={{
            flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0,
            background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8,
            padding: 12,
          }}>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.8, color: C.accent, fontWeight: 600, marginBottom: 10 }}>
              MIV Assist
            </div>

            {/* Checkbox: Use selected text */}
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: C.textMuted, cursor: 'pointer', marginBottom: 6 }}>
              <input
                type="checkbox"
                checked={assistUseSelection}
                onChange={e => setAssistUseSelection(e.target.checked)}
                style={{ marginTop: 2, accentColor: C.accent }}
              />
              <span>
                Use selected text
                {assistSelection ? (
                  <span style={{ color: C.textDim, marginLeft: 4 }}>
                    ({assistSelection.length} chars)
                  </span>
                ) : (
                  <span style={{ color: C.textDim, marginLeft: 4 }}>
                    — select in submission
                  </span>
                )}
              </span>
            </label>
            {assistUseSelection && assistSelection && (
              <div style={{
                background: C.inputBg, borderRadius: 4, padding: '4px 8px', fontSize: 11,
                color: C.textDim, maxHeight: 48, overflowY: 'auto', marginBottom: 8, marginLeft: 22,
                borderLeft: `2px solid ${C.accent}`,
              }}>
                {assistSelection.length > 150 ? assistSelection.slice(0, 150) + '…' : assistSelection}
              </div>
            )}

            {/* Checkbox: Reference assignment */}
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: C.textMuted, cursor: 'pointer', marginBottom: 10 }}>
              <input
                type="checkbox"
                checked={assistUseAssignment}
                onChange={e => setAssistUseAssignment(e.target.checked)}
                style={{ accentColor: C.accent }}
              />
              <span>Reference assignment instructions</span>
            </label>

            {/* Prompt input — grows to fill */}
            <textarea
              value={assistPrompt}
              onChange={(e) => setAssistPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !assistLoading) { e.preventDefault(); handleAssistSubmit() } }}
              placeholder="Guide MIV: e.g. give feedback on argument structure, suggest how to strengthen the thesis…"
              style={{
                flex: 1, minHeight: 40, width: '100%', background: C.inputBg, border: `1px solid ${C.borderHover}`,
                borderRadius: 6, padding: '8px 10px', color: C.text, fontSize: 12, lineHeight: 1.4,
                resize: 'none', fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box',
              }}
              onFocus={e => e.target.style.borderColor = C.accent}
              onBlur={e => e.target.style.borderColor = C.borderHover}
            />

            {/* Generate button */}
            <button
              onClick={handleAssistSubmit}
              disabled={assistLoading || !assistPrompt.trim()}
              style={{
                width: '100%', marginTop: 8, background: C.accent, color: 'white', border: 'none',
                borderRadius: 6, padding: '8px 12px', fontSize: 12, fontWeight: 500, cursor: 'pointer',
                opacity: (assistLoading || !assistPrompt.trim()) ? 0.5 : 1, flexShrink: 0,
              }}
            >
              {assistLoading ? 'MIV is drafting…' : 'Generate Comment →'}
            </button>
          </div>

          {/* Action buttons + progress — pinned to bottom */}
          <div style={{ marginTop: 'auto', flexShrink: 0 }}>
            {canvasPushStatus && (
              <div style={{
                marginBottom: 8, padding: '5px 10px', borderRadius: 5, fontSize: 11,
                display: 'flex', alignItems: 'center', gap: 5,
                background: canvasPushStatus === 'synced' ? C.gradeBgP
                  : canvasPushStatus === 'failed' ? C.gradeBgNP
                  : C.kbdBg,
                color: canvasPushStatus === 'synced' ? C.green
                  : canvasPushStatus === 'failed' ? C.red
                  : C.textDim,
                border: `1px solid ${canvasPushStatus === 'synced' ? C.green : canvasPushStatus === 'failed' ? C.red : C.border}`,
              }}>
                {canvasPushStatus === 'synced' && '✓ Pushed to Canvas'}
                {canvasPushStatus === 'failed' && '✗ Canvas push failed — use "Push to Canvas" button'}
                {canvasPushStatus === 'skipped' && '○ Saved locally (no Canvas push)'}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
              <button
                onClick={handleSaveNext}
                disabled={saving}
                style={{
                  padding: 10, borderRadius: 6, border: 'none', fontSize: 13, fontWeight: 500,
                  cursor: 'pointer', background: C.accent, color: 'white',
                  opacity: saving ? 0.5 : 1,
                }}
              >
                {saving ? 'Saving...' : 'Save & Next \u2193'}
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                style={{
                  padding: 10, borderRadius: 6, border: `1px solid ${C.borderHover}`,
                  fontSize: 13, fontWeight: 500, cursor: 'pointer',
                  background: C.inputBg, color: C.textMuted,
                  opacity: saving ? 0.5 : 1,
                }}
              >
                Save
              </button>
            </div>

            {/* Progress bar */}
            <div style={{ paddingTop: 12, borderTop: `1px solid ${C.border}` }}>
              <div style={{ fontSize: 11, color: C.textDim, marginBottom: 6, display: 'flex', justifyContent: 'space-between' }}>
                <span>Grading progress</span>
                <span>{progress.graded} / {progress.total} graded</span>
              </div>
              <div style={{ height: 4, background: C.border, borderRadius: 2, overflow: 'hidden' }}>
                <div style={{ height: '100%', background: C.green, borderRadius: 2, width: `${progressPct}%`, transition: 'width 0.3s' }} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {syncOpen && (
        <SyncModal
          C={C}
          loading={syncLoading}
          data={syncData}
          actions={syncActions}
          onActionChange={(uid, dir) => setSyncActions(prev => ({ ...prev, [uid]: dir }))}
          onBulkAction={(uids, dir) => setSyncActions(prev => {
            const next = { ...prev }
            uids.forEach(uid => { next[uid] = dir })
            return next
          })}
          applyLoading={applyLoading}
          applyResult={applyResult}
          onApply={handleApplySync}
          onClose={handleCloseSync}
        />
      )}
    </div>
  )
}

// Helper components

function Kbd({ children, C }) {
  return (
    <kbd style={{
      background: C?.kbdBg || '#2a2a3a', border: `1px solid ${C?.kbdBorder || '#3a3a4a'}`, borderRadius: 3,
      padding: '1px 5px', fontFamily: 'inherit', fontSize: 11, color: C?.kbdText || '#9090a0',
    }}>
      {children}
    </kbd>
  )
}

function NavBtn({ children, onClick, disabled, C }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        background: C?.inputBg || '#1a1a2a', border: `1px solid ${C?.borderHover || '#3a3a4a'}`,
        color: disabled ? C?.textDim || '#4a4a5a' : C?.textMuted || '#9090a0',
        borderRadius: 4, padding: '3px 10px', fontSize: 12, cursor: disabled ? 'default' : 'pointer',
        flex: 1,
      }}
    >
      {children}
    </button>
  )
}

function GradeBtn({ label, selected, selectedStyle, onClick, C }) {
  const baseStyle = {
    flex: 1, padding: 10, borderRadius: 6, border: `2px solid ${C?.borderHover || '#3a3a4a'}`,
    background: C?.inputBg || '#1a1a2a', color: C?.textMuted || '#b0b0c0', fontSize: 14, fontWeight: 600,
    cursor: 'pointer', textAlign: 'center', transition: 'all 0.15s',
  }
  return (
    <button
      onClick={onClick}
      style={selected ? { ...baseStyle, ...selectedStyle } : baseStyle}
    >
      {label}
    </button>
  )
}


// --- Submission Pulse: algorithmic coverage analysis (no AI, no network) ---

const STOP_WORDS = new Set([
  'the','a','an','is','are','was','were','be','been','being','have','has','had',
  'do','does','did','will','would','could','should','may','might','shall','can',
  'of','in','to','for','with','on','at','by','from','as','into','through','during',
  'before','after','above','below','between','under','again','further','then','once',
  'and','but','or','nor','not','so','yet','both','either','neither','each','every',
  'all','any','few','more','most','other','some','such','no','only','own','same',
  'than','too','very','just','about','up','out','if','when','where','how','what',
  'which','who','whom','this','that','these','those','it','its','i','me','my',
  'we','our','you','your','he','she','they','them','his','her','their',
  'also','like','well','even','because','while','although','however','therefore',
  'there','here','much','many','make','made','get','got','take','go','come',
])

function extractKeyPhrases(html) {
  const text = html.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' ')
  // Extract 2-3 word phrases that aren't all stop words
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean)
  const phrases = new Map()
  for (let i = 0; i < words.length - 1; i++) {
    if (STOP_WORDS.has(words[i]) && STOP_WORDS.has(words[i + 1])) continue
    const bi = [words[i], words[i + 1]].filter(w => !STOP_WORDS.has(w)).join(' ')
    if (bi.length > 3) phrases.set(bi, (phrases.get(bi) || 0) + 1)
  }
  // Also extract significant single words (nouns/verbs likely)
  for (const w of words) {
    if (!STOP_WORDS.has(w) && w.length > 4) {
      phrases.set(w, (phrases.get(w) || 0) + 1)
    }
  }
  // Return top phrases sorted by frequency
  return [...phrases.entries()]
    .filter(([, c]) => c >= 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([phrase]) => phrase)
}

// Concern categories with trigger phrases
// These flag content for instructor review — not censorship, just awareness
const CONCERN_PATTERNS = [
  {
    category: 'Self-harm / Crisis',
    color: '#f87171',
    icon: '⚠',
    patterns: [
      /\b(want(?:ed|ing|s)?\s+to\s+(?:die|end\s+it|kill\s+my|hurt\s+my))/,
      /\b(sui[c]id[ae]l?|self[- ]?harm|cut(?:ting)?\s+my(?:self)?)\b/,
      /\b(don'?t\s+want\s+to\s+(?:live|be\s+alive|exist))/,
      /\b(end(?:ing)?\s+my\s+life|no\s+(?:reason|point)\s+(?:to|in)\s+liv)/,
      /\b(kill(?:ing)?\s+myself)\b/,
    ],
  },
  {
    category: 'Profanity',
    color: '#fbbf24',
    icon: '◈',
    patterns: [
      /\b(fu+c+k+|sh[i!1]+t+|a+ss+ho+le|bul+sh[i!1]+t|dammn?|damn)\b/,
      /\b(bit+ch|dick|bastard|crap+|pis+(?:ed|ing)?)\b/,
    ],
  },
  {
    category: 'Discrimination / Hate',
    color: '#f87171',
    icon: '⚠',
    patterns: [
      /\b(hate\s+(?:all\s+)?(?:black|white|asian|arab|muslim|jewish|gay|trans|immigrant|mexican|chinese))/i,
      /\b((?:those|these|the)\s+(?:people|ones)\s+(?:should|need\s+to|deserve))/,
      /\b(go\s+back\s+(?:to|where))\b/,
      /\b((?:race|genetic(?:ally)?)\s+(?:superior|inferior))\b/,
      /\b(don'?t\s+belong\s+(?:here|in))\b/,
    ],
  },
  {
    category: 'Violence',
    color: '#f87171',
    icon: '⚠',
    patterns: [
      /\b(want(?:ed|ing|s)?\s+to\s+(?:hit|punch|hurt|attack|shoot|stab|kill)\s+(?:him|her|them|someone|people))/,
      /\b(bring(?:ing)?\s+(?:a\s+)?(?:gun|knife|weapon))\b/,
      /\b(bomb\s+threat|shoot\s+up)\b/,
    ],
  },
  {
    category: 'Substance abuse',
    color: '#fbbf24',
    icon: '◈',
    patterns: [
      /\b(black(?:ed|ing)?\s+out\s+(?:from|after|drunk))/,
      /\b((?:so|got|getting|was)\s+(?:wasted|hammered|trashed|smashed|plastered))\b/,
      /\b((?:pop(?:ping)?|took|taking|snort(?:ed|ing)?)\s+(?:pills?|xan(?:ax)?|adder(?:all)?|oxy|molly|coke|acid))\b/,
    ],
  },
  {
    category: 'Academic integrity',
    color: '#fbbf24',
    icon: '◈',
    patterns: [
      /\b(wrote\s+this\s+(?:for|with)\s+(?:chat\s*gpt|ai|claude|gpt))\b/,
      /\b((?:chat\s*gpt|ai|claude)\s+(?:wrote|generated|created)\s+this)\b/,
      /\b(copied?\s+(?:this\s+)?from\s+(?:the\s+internet|wikipedia|online|someone))\b/,
      /\b(paid\s+someone\s+to\s+write)\b/,
    ],
  },
]

function detectConcerns(textLower) {
  const found = []
  for (const { category, color, icon, patterns } of CONCERN_PATTERNS) {
    for (const re of patterns) {
      const match = textLower.match(re)
      if (match) {
        found.push({ category, color, icon, match: match[0] })
        break // one match per category is enough
      }
    }
  }
  return found
}

function analyzeSubmission(bodyHtml, instructionsHtml) {
  const bodyText = bodyHtml.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' ')
  const instrText = instructionsHtml.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' ')
  const bodyLower = bodyText.toLowerCase()
  const bodyWords = bodyText.replace(/[^a-z0-9\s'-]/gi, '').split(/\s+/).filter(Boolean)
  const sentences = bodyText.split(/[.!?]+/).filter(s => s.trim().length > 5)

  // Word count + target extraction
  const wordCount = bodyWords.length
  const wcMatch = instrText.match(/(\d{2,})\s*(?:words?|word minimum|word max)/i)
  const targetWords = wcMatch ? parseInt(wcMatch[1]) : null

  // Prompt coverage: key phrases from instructions found in submission
  const keyPhrases = extractKeyPhrases(instructionsHtml)
  const coverage = keyPhrases.map(phrase => ({
    phrase,
    found: bodyLower.includes(phrase),
  }))
  const coverageRate = keyPhrases.length > 0
    ? coverage.filter(c => c.found).length / keyPhrases.length
    : 0

  // Voice: first-person pronoun density (reflection indicator)
  const firstPerson = bodyWords.filter(w => /^(i|me|my|mine|myself|i'm|i've|i'd|i'll)$/i.test(w)).length
  const firstPersonRate = wordCount > 0 ? firstPerson / wordCount : 0

  // Specificity: capitalized words mid-sentence (proper nouns, places, names)
  const properNouns = bodyText.match(/(?<=[a-z]\s)[A-Z][a-z]{2,}/g) || []
  const uniqueProper = new Set(properNouns.map(n => n.toLowerCase())).size

  // Structure
  const paragraphs = bodyHtml.split(/<\/p>|<br\s*\/?>\s*<br\s*\/?>/i).filter(p =>
    p.replace(/<[^>]*>/g, '').trim().length > 20
  ).length || sentences.length
  const avgSentenceLen = sentences.length > 0
    ? Math.round(bodyWords.length / sentences.length)
    : 0

  // Vocabulary richness
  const uniqueWords = new Set(bodyWords.map(w => w.toLowerCase().replace(/[^a-z]/g, '')).filter(w => w.length > 2))
  const vocabRichness = wordCount > 0 ? uniqueWords.size / wordCount : 0

  // Concern detection — flag content that may need instructor attention
  const concerns = detectConcerns(bodyLower)

  return {
    wordCount, targetWords,
    coverage, coverageRate,
    firstPersonRate,
    uniqueProper,
    paragraphs, avgSentenceLen,
    vocabRichness,
    concerns,
  }
}

function PulseBar({ value, max, color, label, detail, C }) {
  const pct = Math.min(100, (value / max) * 100)
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
      <span style={{ width: 90, color: C?.textMuted || '#b0b0c0', flexShrink: 0 }}>{label}</span>
      <div style={{ flex: 1, height: 6, background: C?.inputBg || '#1a1a2a', borderRadius: 3, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pct}%`, background: color, borderRadius: 3, transition: 'width 0.3s' }} />
      </div>
      <span style={{ width: 60, textAlign: 'right', color: C?.textDim || '#6b6b7b', flexShrink: 0, fontSize: 10 }}>{detail}</span>
    </div>
  )
}

function SubmissionPulse({ body, instructions, open, onToggle, C }) {
  const hasText = body && body.replace(/<[^>]*>/g, '').trim().length > 10
  const analysis = hasText ? analyzeSubmission(body, instructions) : null
  const {
    wordCount = 0, targetWords = null,
    coverage = [], coverageRate = 0,
    firstPersonRate = 0,
    uniqueProper = 0,
    paragraphs = 0, avgSentenceLen = 0,
    vocabRichness = 0,
    concerns = [],
  } = analysis || {}

  // Color logic
  const wcColor = !targetWords ? C.accent
    : wordCount >= targetWords * 0.9 ? C.green
    : wordCount >= targetWords * 0.6 ? C.amber
    : C.red
  const coverageColor = coverageRate > 0.5 ? C.green : coverageRate > 0.25 ? C.amber : C.red
  const voiceColor = firstPersonRate > 0.03 ? C.green : firstPersonRate > 0.015 ? C.amber : C.textDim

  return (
    <div>
      <div
        onClick={onToggle}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', userSelect: 'none' }}
      >
        <h2 style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.8, color: C.accent, fontWeight: 600, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          Submission Pulse
          {/* Mini summary dots when collapsed */}
          {!open && hasText && (
            <span style={{ display: 'flex', gap: 4, marginLeft: 4, alignItems: 'center' }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: wcColor }} title="Word count" />
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: coverageColor }} title="Coverage" />
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: voiceColor }} title="Voice" />
              <span style={{
                fontSize: 10, marginLeft: 4,
                color: concerns.length === 0 ? C.textDim : concerns.some(c => c.color === '#f87171') ? C.red : C.amber,
              }} title={concerns.length > 0 ? concerns.map(c => c.category).join(', ') : 'No concerns'}>
                ▲
              </span>
            </span>
          )}
          {!open && !hasText && (
            <span style={{ fontSize: 10, color: C.textDim, marginLeft: 4 }}>— no text</span>
          )}
        </h2>
        <span style={{ fontSize: 11, color: C.textDim }}>
          {open ? 'collapse \u25B2' : 'expand \u25BC'}
        </span>
      </div>

      {open && !hasText && (
        <div style={{
          background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8,
          padding: '12px 16px', marginTop: 8, fontSize: 11, color: C.textDim,
        }}>
          No analyzable text — submission may be a file upload (PDF) or not yet pulled.
        </div>
      )}

      {open && hasText && (
        <div style={{
          background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8,
          padding: '12px 16px', marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8,
        }}>
          {/* Concern alerts */}
          <div style={{
            background: concerns.length > 0 ? C.gradeBgNP : C.gradeBgP,
            border: `1px solid ${C.border}`,
            borderRadius: 6,
            padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 4,
          }}>
            {concerns.length === 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
                <span style={{ color: C.green }}>✓</span>
                <span style={{ color: C.textDim }}>No content concerns detected</span>
              </div>
            ) : (
              concerns.map(({ category, color, icon, match }, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
                  <span style={{ color, flexShrink: 0 }}>{icon}</span>
                  <span style={{ color, fontWeight: 600, flexShrink: 0 }}>{category}</span>
                  <span style={{ color: C.textDim, fontStyle: 'italic', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    "{match}"
                  </span>
                </div>
              ))
            )}
          </div>

          {/* Bars */}
          <PulseBar C={C}
            value={wordCount}
            max={targetWords || Math.max(wordCount, 300)}
            color={wcColor}
            label="Word count"
            detail={targetWords ? `${wordCount} / ${targetWords}` : `${wordCount}`}
          />
          <PulseBar C={C}
            value={coverageRate * 100}
            max={100}
            color={coverageColor}
            label="Topic coverage"
            detail={`${Math.round(coverageRate * 100)}%`}
          />
          <PulseBar C={C}
            value={firstPersonRate * 1000}
            max={60}
            color={voiceColor}
            label="Personal voice"
            detail={firstPersonRate > 0.03 ? 'strong' : firstPersonRate > 0.015 ? 'moderate' : 'low'}
          />
          <PulseBar C={C}
            value={vocabRichness * 100}
            max={80}
            color={vocabRichness > 0.45 ? C.green : vocabRichness > 0.3 ? C.amber : C.textDim}
            label="Vocab richness"
            detail={`${Math.round(vocabRichness * 100)}%`}
          />

          {/* Structure row */}
          <div style={{ display: 'flex', gap: 16, fontSize: 10, color: C.textDim, marginTop: 2 }}>
            <span>{paragraphs} paragraph{paragraphs !== 1 ? 's' : ''}</span>
            <span>~{avgSentenceLen} words/sentence</span>
            <span>{uniqueProper} proper noun{uniqueProper !== 1 ? 's' : ''}</span>
          </div>

          {/* Coverage map: dot grid of key phrases */}
          {coverage.length > 0 && (
            <div style={{ marginTop: 4 }}>
              <div style={{ fontSize: 10, color: C.textDim, marginBottom: 4 }}>Assignment keywords:</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {coverage.map(({ phrase, found }) => (
                  <span
                    key={phrase}
                    title={phrase}
                    style={{
                      fontSize: 10, padding: '2px 6px', borderRadius: 3,
                      background: found ? C.gradeBgP : C.inputBg,
                      color: found ? C.green : C.textDim,
                      border: `1px solid ${C.border}`,
                    }}
                  >
                    {phrase}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Canvas Sync Modal ────────────────────────────────────────────────────────

const STATUS_LABEL = { conflict: 'Conflict', local_only: 'Local Only', canvas_only: 'Canvas Only', match: 'Match', ungraded: 'Ungraded' }
const STATUS_COLOR = { conflict: '#f87171', local_only: '#fbbf24', canvas_only: '#60a5fa', match: '#34d399', ungraded: '#6b6b7b' }

function SyncModal({ C, loading, data, actions, onActionChange, onBulkAction, applyLoading, applyResult, onApply, onClose }) {
  const overlay = {
    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.72)', zIndex: 9999,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  }
  const modal = {
    background: C.surface, border: `1px solid ${C.border}`, borderRadius: 10,
    width: 680, maxWidth: '96vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column',
    boxShadow: '0 24px 64px rgba(0,0,0,0.6)',
  }

  const pendingCount = Object.values(actions).filter(a => a !== 'skip').length

  return (
    <div style={overlay} onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div style={modal}>
        {/* Header */}
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600, color: C.text }}>Canvas Grade Sync</div>
            {data && !data.error && (
              <div style={{ fontSize: 12, color: C.textDim, marginTop: 2 }}>{data.assignment_name}</div>
            )}
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: C.textDim, cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflow: 'auto', padding: '16px 20px' }}>
          {loading && (
            <div style={{ textAlign: 'center', padding: 60, color: C.textDim }}>Fetching Canvas grades…</div>
          )}

          {data?.error && (
            <div style={{ color: C.red, padding: 20 }}>Error: {data.error}</div>
          )}

          {data && !data.error && !loading && (() => {
            const { summary, students } = data
            const conflicts = students.filter(s => s.status === 'conflict')
            const localOnly = students.filter(s => s.status === 'local_only')
            const canvasOnly = students.filter(s => s.status === 'canvas_only')

            return (
              <>
                {/* Summary bar */}
                <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
                  {Object.entries(summary).map(([key, count]) => count > 0 && (
                    <div key={key} style={{
                      fontSize: 12, padding: '4px 10px', borderRadius: 20,
                      background: C.inputBg, border: `1px solid ${STATUS_COLOR[key] || C.border}`,
                      color: STATUS_COLOR[key] || C.textDim,
                    }}>
                      {count} {STATUS_LABEL[key] || key}
                    </div>
                  ))}
                </div>

                {/* Conflicts */}
                {conflicts.length > 0 && (
                  <SyncSection
                    title="Conflicts — grades differ between local and Canvas"
                    color={STATUS_COLOR.conflict}
                    students={conflicts}
                    actions={actions}
                    onActionChange={onActionChange}
                    C={C}
                    bulkActions={[
                      { label: 'All → Local wins', onClick: () => onBulkAction(conflicts.map(s => s.canvas_user_id), 'push') },
                      { label: 'All → Canvas wins', onClick: () => onBulkAction(conflicts.map(s => s.canvas_user_id), 'pull') },
                    ]}
                  />
                )}

                {/* Local only */}
                {localOnly.length > 0 && (
                  <SyncSection
                    title="Local Only — graded here, not yet in Canvas"
                    color={STATUS_COLOR.local_only}
                    students={localOnly}
                    actions={actions}
                    onActionChange={onActionChange}
                    C={C}
                    bulkActions={[
                      { label: 'Push all to Canvas', onClick: () => onBulkAction(localOnly.map(s => s.canvas_user_id), 'push') },
                      { label: 'Skip all', onClick: () => onBulkAction(localOnly.map(s => s.canvas_user_id), 'skip') },
                    ]}
                  />
                )}

                {/* Canvas only */}
                {canvasOnly.length > 0 && (
                  <SyncSection
                    title="Canvas Only — graded in Canvas, not yet local"
                    color={STATUS_COLOR.canvas_only}
                    students={canvasOnly}
                    actions={actions}
                    onActionChange={onActionChange}
                    C={C}
                    bulkActions={[
                      { label: 'Pull all to local', onClick: () => onBulkAction(canvasOnly.map(s => s.canvas_user_id), 'pull') },
                      { label: 'Skip all', onClick: () => onBulkAction(canvasOnly.map(s => s.canvas_user_id), 'skip') },
                    ]}
                  />
                )}

                {conflicts.length === 0 && localOnly.length === 0 && canvasOnly.length === 0 && (
                  <div style={{ textAlign: 'center', padding: '40px 20px', color: C.green }}>
                    ✓ All grades are in sync between local and Canvas.
                  </div>
                )}
              </>
            )
          })()}

          {applyResult && (
            <div style={{
              marginTop: 12, padding: '10px 14px', borderRadius: 6,
              background: applyResult.error ? C.gradeBgNP : C.gradeBgP,
              color: applyResult.error ? C.red : C.green,
              border: `1px solid ${applyResult.error ? C.red : C.green}`,
              fontSize: 13,
            }}>
              {applyResult.error ? `Error: ${applyResult.error}` :
                applyResult.message ? applyResult.message :
                `Applied: ${applyResult.pushed || 0} pushed to Canvas, ${applyResult.pulled || 0} pulled to local. ${applyResult.failed || 0} failed.`}
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: '12px 20px', borderTop: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12, color: C.textDim }}>
            {pendingCount > 0 ? `${pendingCount} action${pendingCount !== 1 ? 's' : ''} pending` : 'No actions selected'}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={onClose} style={{ background: C.inputBg, color: C.textMuted, border: `1px solid ${C.borderHover}`, padding: '6px 14px', borderRadius: 6, fontSize: 13, cursor: 'pointer' }}>
              Close
            </button>
            <button
              onClick={onApply}
              disabled={applyLoading || pendingCount === 0}
              style={{
                background: pendingCount > 0 ? C.accent : C.inputBg,
                color: pendingCount > 0 ? 'white' : C.textDim,
                border: 'none', padding: '6px 14px', borderRadius: 6, fontSize: 13,
                cursor: pendingCount > 0 ? 'pointer' : 'default', fontWeight: 500,
                opacity: applyLoading ? 0.6 : 1,
              }}
            >
              {applyLoading ? 'Applying…' : `Apply ${pendingCount} Change${pendingCount !== 1 ? 's' : ''}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function SyncSection({ title, color, students, actions, onActionChange, C, bulkActions }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color, textTransform: 'uppercase', letterSpacing: 0.5 }}>{title}</div>
        <div style={{ display: 'flex', gap: 6 }}>
          {bulkActions.map(a => (
            <button key={a.label} onClick={a.onClick} style={{
              fontSize: 11, padding: '3px 8px', borderRadius: 4,
              background: C.inputBg, border: `1px solid ${C.borderHover}`, color: C.textMuted, cursor: 'pointer',
            }}>{a.label}</button>
          ))}
        </div>
      </div>
      <div style={{ border: `1px solid ${C.border}`, borderRadius: 6, overflow: 'hidden' }}>
        {students.map((s, i) => (
          <SyncRow key={s.canvas_user_id} student={s} action={actions[s.canvas_user_id] || 'skip'} onAction={dir => onActionChange(s.canvas_user_id, dir)} C={C} isLast={i === students.length - 1} />
        ))}
      </div>
    </div>
  )
}

function SyncRow({ student, action, onAction, C, isLast }) {
  const { name, local_grade, canvas_grade, status } = student
  const btn = (label, dir, color) => (
    <button
      onClick={() => onAction(action === dir ? 'skip' : dir)}
      style={{
        fontSize: 11, padding: '3px 8px', borderRadius: 4, cursor: 'pointer', fontWeight: 500,
        background: action === dir ? color : C.inputBg,
        color: action === dir ? 'white' : C.textMuted,
        border: `1px solid ${action === dir ? color : C.borderHover}`,
      }}
    >{label}</button>
  )

  return (
    <div style={{
      display: 'flex', alignItems: 'center', padding: '8px 12px',
      borderBottom: isLast ? 'none' : `1px solid ${C.border}`,
      background: C.surface, gap: 12,
    }}>
      <div style={{ flex: 1, fontSize: 13, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
        <span style={{ color: local_grade ? C.text : C.textDim, minWidth: 32, textAlign: 'center', fontWeight: 600 }}>{local_grade || '—'}</span>
        <span style={{ color: C.textDim }}>local</span>
        <span style={{ color: C.textDim, margin: '0 4px' }}>↔</span>
        <span style={{ color: C.textDim }}>canvas</span>
        <span style={{ color: canvas_grade ? C.text : C.textDim, minWidth: 32, textAlign: 'center', fontWeight: 600 }}>{canvas_grade || '—'}</span>
      </div>
      <div style={{ display: 'flex', gap: 4 }}>
        {(status === 'conflict' || status === 'local_only') && btn('Local →', 'push', STATUS_COLOR.local_only)}
        {(status === 'conflict' || status === 'canvas_only') && btn('← Canvas', 'pull', STATUS_COLOR.canvas_only)}
      </div>
    </div>
  )
}
