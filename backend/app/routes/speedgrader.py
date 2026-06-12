import os
import json
import asyncio
import logging
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload
from pydantic import BaseModel
from typing import Optional
import httpx

from app.database import get_db
from app.models import (
    Course, Student, Enrollment, Assignment, Submission, SpeedGraderGrade,
    MIVActivityLog,
)
from app import canvas_client

router = APIRouter()
logger = logging.getLogger(__name__)

CANVAS_BASE_URL = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1")
RATE_LIMIT_DELAY = 0.4


def _parse_datetime(dt_str):
    if not dt_str:
        return None
    try:
        return datetime.fromisoformat(dt_str.replace("Z", "+00:00"))
    except (ValueError, TypeError):
        return None


def _canvas_grade_to_pnp(grade_str):
    """Convert Canvas grade string to P/NP/I. Canvas uses 'complete'/'pass' for P,
    'fail' for NP, and 'incomplete' for I."""
    if not grade_str:
        return None
    g = grade_str.strip().lower()
    if g in ("complete", "pass", "p"):
        return "P"
    elif g in ("fail", "np", "f"):
        return "NP"
    elif g == "incomplete":
        return "I"
    return None


import re
_QUIZ_META_RE = re.compile(r"^user:\s*\d+,\s*quiz:\s*\d+", re.IGNORECASE)


def _is_real_body(body_text):
    """Return True if body looks like actual student writing, not Canvas quiz metadata."""
    if not body_text:
        return False
    stripped = body_text.strip()
    if not stripped:
        return False
    # Canvas quiz submissions return "user: XXXXX, quiz: XXXXX, score: ..."
    if _QUIZ_META_RE.match(stripped):
        return False
    return True



def _strip_canvas_scripts(html):
    """Remove Canvas-injected script tags from discussion HTML."""
    return re.sub(r'<script[^>]*>.*?</script>', '', html, flags=re.DOTALL)


def _build_discussion_html(posts, student_name):
    """Build visually structured HTML for a student's discussion posts.
    Original posts get a highlighted border. Replies show who they're replying to.
    Uses CSS classes so the frontend can theme them."""
    parts = []
    has_original = any(p["type"] == "original" for p in posts)

    for p in posts:
        msg = _strip_canvas_scripts(p["message"])
        if p["type"] == "original":
            parts.append(
                f'<div class="disc-original" data-post-type="original">'
                f'<div class="disc-label disc-label-original">'
                f'Original Response to Prompt</div>'
                f'{msg}</div>'
            )
        else:
            reply_to = p.get("reply_to_author", "another student")
            parts.append(
                f'<div class="disc-reply" data-post-type="reply">'
                f'<div class="disc-label disc-label-reply">'
                f'Replying to {reply_to}</div>'
                f'{msg}</div>'
            )

    if not has_original:
        parts.insert(0,
            '<div class="disc-warning" data-post-type="warning">'
            'No original response to the discussion prompt — '
            'only replies to other students.</div>'
        )

    return "".join(parts)


@router.get("/courses/{course_id}/speedgrader/init")
async def speedgrader_init(course_id: int, db: Session = Depends(get_db)):
    """Get assignments and course info for the SpeedGrader.
    Auto-syncs from Canvas if no assignments found (e.g. after server restart)."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    assignments = (
        db.query(Assignment)
        .filter(Assignment.course_id == course_id, Assignment.published == True)
        .order_by(Assignment.position, Assignment.id)
        .all()
    )

    # Auto-sync from Canvas if data was cleared (e.g. server restart)
    if not assignments:
        logger.info("SpeedGrader init: no assignments for course %d, auto-syncing from Canvas", course_id)
        from app.routes.canvas import sync_courses, SyncRequest
        req = SyncRequest(canvas_course_ids=[course.canvas_course_id])
        await sync_courses(req, db)
        assignments = (
            db.query(Assignment)
            .filter(Assignment.course_id == course_id, Assignment.published == True)
            .order_by(Assignment.position, Assignment.id)
            .all()
        )

    return {
        "course": {
            "id": course.id,
            "canvas_course_id": course.canvas_course_id,
            "name": course.name,
            "course_code": course.course_code,
            "course_type": course.course_type,
        },
        "assignments": [
            {
                "id": a.id,
                "canvas_assignment_id": a.canvas_assignment_id,
                "name": a.name,
                "description": a.description,
                "due_at": str(a.due_at) if a.due_at else None,
            }
            for a in assignments
        ],
    }


@router.get("/courses/{course_id}/speedgrader/assignment/{assignment_id}")
async def speedgrader_assignment(course_id: int, assignment_id: int, db: Session = Depends(get_db)):
    """Get roster with submission status and local grades for an assignment.
    Shows grades from both local SpeedGraderGrade table AND Canvas submission data.
    Auto-syncs from Canvas if no enrollments found (e.g. after cold start)."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    assignment = db.query(Assignment).filter(
        Assignment.id == assignment_id, Assignment.course_id == course_id
    ).first()
    if not assignment:
        raise HTTPException(status_code=404, detail="Assignment not found")

    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id)
        .options(joinedload(Enrollment.student))
        .all()
    )

    # Auto-sync from Canvas if enrollments were cleared (cold start wipes students/enrollments)
    if not enrollments:
        logger.info("SpeedGrader assignment: no enrollments for course %d, auto-syncing from Canvas", course_id)
        from app.routes.canvas import sync_courses, SyncRequest
        req = SyncRequest(canvas_course_ids=[course.canvas_course_id])
        await sync_courses(req, db)
        enrollments = (
            db.query(Enrollment)
            .filter(Enrollment.course_id == course_id)
            .options(joinedload(Enrollment.student))
            .all()
        )

    submissions = (
        db.query(Submission)
        .filter(Submission.assignment_id == assignment_id)
        .all()
    )
    sub_lookup = {s.student_id: s for s in submissions}

    local_grades = (
        db.query(SpeedGraderGrade)
        .filter(
            SpeedGraderGrade.canvas_course_id == course.canvas_course_id,
            SpeedGraderGrade.canvas_assignment_id == assignment.canvas_assignment_id,
        )
        .all()
    )
    grade_lookup = {g.canvas_user_id: g for g in local_grades}

    roster = []
    for e in enrollments:
        student = e.student
        sub = sub_lookup.get(student.id)
        local_grade = grade_lookup.get(student.canvas_user_id)

        # Determine effective grade: local override > Canvas grade
        effective_grade = None
        if local_grade and local_grade.grade:
            effective_grade = local_grade.grade
        elif sub and sub.grade:
            effective_grade = _canvas_grade_to_pnp(sub.grade)

        # Determine status
        if effective_grade:
            status = "graded"
        elif sub and (sub.workflow_state not in ("unsubmitted", None) or sub.submitted_at):
            status = "submitted"
        else:
            status = "no-sub"

        roster.append({
            "student_id": student.id,
            "canvas_user_id": student.canvas_user_id,
            "name": student.sortable_name or student.name,
            "display_name": student.name,
            "status": status,
            "grade": effective_grade,
            "has_comment": bool(local_grade and local_grade.comment),
            "submitted_at": str(sub.submitted_at) if sub and sub.submitted_at else None,
            "canvas_graded": bool(sub and sub.graded_at),
        })

    roster.sort(key=lambda r: r["name"])
    graded_count = sum(1 for r in roster if r["grade"])

    return {
        "assignment": {
            "id": assignment.id,
            "canvas_assignment_id": assignment.canvas_assignment_id,
            "name": assignment.name,
            "description": assignment.description,
        },
        "roster": roster,
        "progress": {"graded": graded_count, "total": len(roster)},
    }


@router.get("/speedgrader/submission/{assignment_id}/{student_id}")
def get_submission_text(assignment_id: int, student_id: int, db: Session = Depends(get_db)):
    """Get submission body text and grade for a student/assignment pair.
    Returns local grade if available, falls back to Canvas grade."""
    submission = (
        db.query(Submission)
        .filter(
            Submission.assignment_id == assignment_id,
            Submission.student_id == student_id,
        )
        .first()
    )

    if not submission:
        return {"body": None, "submitted_at": None, "workflow_state": "unsubmitted",
                "grade": None, "comment": None, "canvas_grade": None}

    assignment = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    student = db.query(Student).filter(Student.id == student_id).first()
    course = db.query(Course).filter(Course.id == assignment.course_id).first() if assignment else None

    local_grade = None
    if assignment and student and course:
        local_grade = (
            db.query(SpeedGraderGrade)
            .filter(
                SpeedGraderGrade.canvas_course_id == course.canvas_course_id,
                SpeedGraderGrade.canvas_assignment_id == assignment.canvas_assignment_id,
                SpeedGraderGrade.canvas_user_id == student.canvas_user_id,
            )
            .first()
        )

    # Effective grade: local > Canvas
    canvas_pnp = _canvas_grade_to_pnp(submission.grade)
    effective_grade = (local_grade.grade if local_grade and local_grade.grade else canvas_pnp)
    effective_comment = (local_grade.comment if local_grade and local_grade.comment else None)

    attachments = json.loads(submission.attachments_json) if submission.attachments_json else []

    return {
        "body": submission.body,
        "submitted_at": str(submission.submitted_at) if submission.submitted_at else None,
        "workflow_state": submission.workflow_state,
        "grade": effective_grade,
        "comment": effective_comment,
        "canvas_grade": canvas_pnp,
        "attachments": attachments,
    }


class GradeInput(BaseModel):
    canvas_course_id: int
    canvas_assignment_id: int
    canvas_user_id: int
    grade: Optional[str] = None
    comment: Optional[str] = None


@router.put("/speedgrader/grade")
async def save_grade(data: GradeInput, db: Session = Depends(get_db)):
    """Save a local grade + comment, then push to Canvas immediately."""
    existing = (
        db.query(SpeedGraderGrade)
        .filter(
            SpeedGraderGrade.canvas_course_id == data.canvas_course_id,
            SpeedGraderGrade.canvas_assignment_id == data.canvas_assignment_id,
            SpeedGraderGrade.canvas_user_id == data.canvas_user_id,
        )
        .first()
    )

    if existing:
        existing.grade = data.grade
        existing.comment = data.comment
        existing.synced_at = None
    else:
        existing = SpeedGraderGrade(
            canvas_course_id=data.canvas_course_id,
            canvas_assignment_id=data.canvas_assignment_id,
            canvas_user_id=data.canvas_user_id,
            grade=data.grade,
            comment=data.comment,
        )
        db.add(existing)

    db.commit()
    db.refresh(existing)

    # Auto-push to Canvas
    canvas_status = "skipped"
    token = os.getenv("CANVAS_API_TOKEN", "")
    if token and data.grade:
        grade_map = {"P": "pass", "NP": "fail", "I": "incomplete"}
        posted_grade = grade_map.get(data.grade)
        if posted_grade:
            try:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.put(
                        f"{CANVAS_BASE_URL}/courses/{data.canvas_course_id}"
                        f"/assignments/{data.canvas_assignment_id}"
                        f"/submissions/{data.canvas_user_id}",
                        headers={"Authorization": f"Bearer {token}"},
                        json={"submission": {"posted_grade": posted_grade}},
                    )
                    if resp.status_code in (200, 201):
                        canvas_status = "synced"
                        # Push comment if present
                        if data.comment:
                            await client.put(
                                f"{CANVAS_BASE_URL}/courses/{data.canvas_course_id}"
                                f"/assignments/{data.canvas_assignment_id}"
                                f"/submissions/{data.canvas_user_id}",
                                headers={"Authorization": f"Bearer {token}"},
                                json={"comment": {"text_comment": data.comment}},
                            )
                        existing.synced_at = datetime.utcnow()
                        db.commit()
                    else:
                        canvas_status = "failed"
                        logger.warning("Canvas push failed (%d): %s", resp.status_code, resp.text[:200])
            except Exception as e:
                canvas_status = "failed"
                logger.warning("Canvas push error: %s", e)

    return {"status": "saved", "canvas": canvas_status}


@router.post("/courses/{course_id}/speedgrader/pull/{assignment_id}")
async def pull_from_canvas(course_id: int, assignment_id: int, db: Session = Depends(get_db)):
    """Pull submissions, grades, and comments from Canvas for a specific assignment.
    Updates local Submission records and seeds SpeedGraderGrade for already-graded work."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    assignment = db.query(Assignment).filter(
        Assignment.id == assignment_id, Assignment.course_id == course_id
    ).first()
    if not assignment:
        raise HTTPException(status_code=404, detail="Assignment not found")

    # Fetch from Canvas with comments
    canvas_subs = await canvas_client.fetch_assignment_submissions(
        course.canvas_course_id, assignment.canvas_assignment_id,
        include_comments=True,
    )

    bodies_updated = 0
    grades_imported = 0
    total = len(canvas_subs)

    for cs in canvas_subs:
        canvas_user_id = cs.get("user_id")
        if not canvas_user_id:
            continue

        student = db.query(Student).filter(Student.canvas_user_id == canvas_user_id).first()
        if not student:
            continue

        sub = db.query(Submission).filter(
            Submission.assignment_id == assignment_id,
            Submission.student_id == student.id,
        ).first()

        # Create submission record if it doesn't exist (e.g. after cold start wipe)
        if not sub:
            sub = Submission(
                canvas_submission_id=cs.get("id"),
                assignment_id=assignment_id,
                student_id=student.id,
                workflow_state=cs.get("workflow_state", "unsubmitted"),
                submitted_at=_parse_datetime(cs.get("submitted_at")),
                submission_type=cs.get("submission_type"),
            )
            db.add(sub)

        # Update submission record with body, grade, etc.
        if sub:
            # Only update body if we don't already have real text AND Canvas gives us real text
            canvas_body = cs.get("body")
            if _is_real_body(canvas_body) and not _is_real_body(sub.body):
                sub.body = canvas_body
                bodies_updated += 1
            # Capture file attachments (resumes, PDFs, etc.)
            canvas_attachments = cs.get("attachments")
            if canvas_attachments:
                sub.attachments_json = json.dumps([
                    {
                        "id": a.get("id"),
                        "filename": a.get("filename") or a.get("display_name"),
                        "content_type": a.get("content-type") or a.get("content_type"),
                        "size": a.get("size"),
                        "url": a.get("url"),
                        "preview_url": a.get("preview_url"),
                    }
                    for a in canvas_attachments
                ])
            if cs.get("grade"):
                sub.grade = cs["grade"]
            if cs.get("score") is not None:
                sub.score = cs["score"]
            sub.graded_at = _parse_datetime(cs.get("graded_at"))
            sub.workflow_state = cs.get("workflow_state", sub.workflow_state)
            sub.submitted_at = _parse_datetime(cs.get("submitted_at")) or sub.submitted_at

        # Seed SpeedGraderGrade if Canvas has a grade and we don't have a local one
        canvas_grade = _canvas_grade_to_pnp(cs.get("grade"))
        if canvas_grade:
            existing_local = (
                db.query(SpeedGraderGrade)
                .filter(
                    SpeedGraderGrade.canvas_course_id == course.canvas_course_id,
                    SpeedGraderGrade.canvas_assignment_id == assignment.canvas_assignment_id,
                    SpeedGraderGrade.canvas_user_id == canvas_user_id,
                )
                .first()
            )

            if not existing_local:
                # Extract latest instructor comment if any
                comment_text = None
                comments = cs.get("submission_comments", [])
                # Get latest non-student comment
                for c in reversed(comments):
                    if c.get("author", {}).get("id") != canvas_user_id:
                        comment_text = c.get("comment")
                        break

                new_sg = SpeedGraderGrade(
                    canvas_course_id=course.canvas_course_id,
                    canvas_assignment_id=assignment.canvas_assignment_id,
                    canvas_user_id=canvas_user_id,
                    grade=canvas_grade,
                    comment=comment_text,
                    synced_at=datetime.utcnow(),  # mark as already synced (came from Canvas)
                )
                db.add(new_sg)
                grades_imported += 1

    # Fetch discussion entries if this is a discussion-type assignment
    discussion_bodies = 0
    if assignment.discussion_topic_id:
        try:
            topic_view = await canvas_client.fetch_discussion_full_topic(
                course.canvas_course_id, assignment.discussion_topic_id
            )
            # Build participant name lookup from the topic view
            participants = {p["id"]: p.get("display_name", f"User {p['id']}")
                           for p in topic_view.get("participants", [])}

            all_entries = topic_view.get("view", [])
            # Build entry_id → entry lookup for resolving parent references
            entry_by_id = {e["id"]: e for e in all_entries if "id" in e}

            # Classify entries: original (no parent_id) vs reply (has parent_id)
            user_thread_posts = {}  # canvas_user_id → list of structured post dicts

            for entry in all_entries:
                uid = entry.get("user_id")
                msg = entry.get("message", "")
                if not uid or not msg:
                    continue

                parent_id = entry.get("parent_id")
                if not parent_id:
                    # Top-level original response to the prompt
                    user_thread_posts.setdefault(uid, []).append({
                        "type": "original",
                        "message": msg,
                        "author": participants.get(uid, f"User {uid}"),
                    })
                else:
                    # Reply to another entry — resolve parent author
                    parent_entry = entry_by_id.get(parent_id, {})
                    parent_uid = parent_entry.get("user_id")
                    reply_to_name = participants.get(parent_uid, "another student") if parent_uid else "another student"
                    user_thread_posts.setdefault(uid, []).append({
                        "type": "reply",
                        "message": msg,
                        "author": participants.get(uid, f"User {uid}"),
                        "reply_to_author": reply_to_name,
                    })

                # Also walk nested replies array if Canvas returns them
                for reply in entry.get("replies", []):
                    ruid = reply.get("user_id")
                    rmsg = reply.get("message", "")
                    if ruid and rmsg:
                        user_thread_posts.setdefault(ruid, []).append({
                            "type": "reply",
                            "message": rmsg,
                            "author": participants.get(ruid, f"User {ruid}"),
                            "reply_to_author": participants.get(uid, f"User {uid}"),
                        })

            # Build styled HTML per student and store in submission body
            for canvas_user_id, posts in user_thread_posts.items():
                student = db.query(Student).filter(Student.canvas_user_id == canvas_user_id).first()
                if not student:
                    continue
                sub = db.query(Submission).filter(
                    Submission.assignment_id == assignment_id,
                    Submission.student_id == student.id,
                ).first()
                if sub:
                    sub.body = _build_discussion_html(posts, participants.get(canvas_user_id, ""))
                    discussion_bodies += 1
        except Exception as e:
            logger.error("Discussion entry fetch failed for topic %d: %s", assignment.discussion_topic_id, e, exc_info=True)

    db.commit()

    return {
        "total_submissions": total,
        "bodies_updated": bodies_updated,
        "grades_imported": grades_imported,
        "discussion_bodies": discussion_bodies,
    }


@router.get("/courses/{course_id}/speedgrader/compare/{assignment_id}")
async def compare_with_canvas(course_id: int, assignment_id: int, db: Session = Depends(get_db)):
    """Fetch fresh Canvas grades and compare against local SpeedGraderGrade.
    Returns per-student diff with status: match / conflict / local_only / canvas_only / ungraded."""
    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token or token == "your_canvas_api_token_here":
        raise HTTPException(status_code=400, detail="Canvas API token not configured")

    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    assignment = db.query(Assignment).filter(
        Assignment.id == assignment_id, Assignment.course_id == course_id
    ).first()
    if not assignment:
        raise HTTPException(status_code=404, detail="Assignment not found")

    canvas_subs = await canvas_client.fetch_assignment_submissions(
        course.canvas_course_id, assignment.canvas_assignment_id
    )
    canvas_grade_lookup = {
        cs["user_id"]: _canvas_grade_to_pnp(cs.get("grade"))
        for cs in canvas_subs if cs.get("user_id")
    }

    local_grades = db.query(SpeedGraderGrade).filter(
        SpeedGraderGrade.canvas_course_id == course.canvas_course_id,
        SpeedGraderGrade.canvas_assignment_id == assignment.canvas_assignment_id,
    ).all()
    local_grade_lookup = {g.canvas_user_id: g.grade for g in local_grades}

    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id)
        .options(joinedload(Enrollment.student))
        .all()
    )

    students = []
    summary = {"match": 0, "conflict": 0, "local_only": 0, "canvas_only": 0, "ungraded": 0}

    for e in enrollments:
        s = e.student
        local_grade = local_grade_lookup.get(s.canvas_user_id)
        canvas_grade = canvas_grade_lookup.get(s.canvas_user_id)

        if not local_grade and not canvas_grade:
            status = "ungraded"
        elif local_grade == canvas_grade:
            status = "match"
        elif local_grade and not canvas_grade:
            status = "local_only"
        elif canvas_grade and not local_grade:
            status = "canvas_only"
        else:
            status = "conflict"

        summary[status] += 1
        if status != "ungraded":
            students.append({
                "canvas_user_id": s.canvas_user_id,
                "name": s.sortable_name or s.name,
                "local_grade": local_grade,
                "canvas_grade": canvas_grade,
                "status": status,
            })

    # Sort: conflicts first, then local_only, canvas_only, matches; alphabetical within
    order = {"conflict": 0, "local_only": 1, "canvas_only": 2, "match": 3}
    students.sort(key=lambda x: (order.get(x["status"], 4), x["name"]))

    return {"assignment_name": assignment.name, "students": students, "summary": summary}


class SyncActionItem(BaseModel):
    canvas_user_id: int
    direction: str   # "push" (local → Canvas) or "pull" (Canvas → local)
    grade: Optional[str] = None  # required for "pull"


class ApplySyncRequest(BaseModel):
    assignment_id: int
    actions: list[SyncActionItem]


@router.post("/courses/{course_id}/speedgrader/apply-sync")
async def apply_sync(course_id: int, req: ApplySyncRequest, db: Session = Depends(get_db)):
    """Apply a set of push/pull grade sync actions for one assignment."""
    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token or token == "your_canvas_api_token_here":
        raise HTTPException(status_code=400, detail="Canvas API token not configured")

    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    assignment = db.query(Assignment).filter(
        Assignment.id == req.assignment_id, Assignment.course_id == course_id
    ).first()
    if not assignment:
        raise HTTPException(status_code=404, detail="Assignment not found")

    grade_map = {"P": "pass", "NP": "fail", "I": "incomplete"}
    pushed = pulled = failed = 0

    async with httpx.AsyncClient(timeout=15.0) as client:
        for action in req.actions:
            if action.direction == "push":
                sg = db.query(SpeedGraderGrade).filter(
                    SpeedGraderGrade.canvas_course_id == course.canvas_course_id,
                    SpeedGraderGrade.canvas_assignment_id == assignment.canvas_assignment_id,
                    SpeedGraderGrade.canvas_user_id == action.canvas_user_id,
                ).first()
                if not sg or not sg.grade:
                    continue
                posted_grade = grade_map.get(sg.grade)
                if not posted_grade:
                    continue
                try:
                    resp = await client.put(
                        f"{CANVAS_BASE_URL}/courses/{course.canvas_course_id}"
                        f"/assignments/{assignment.canvas_assignment_id}"
                        f"/submissions/{action.canvas_user_id}",
                        headers={"Authorization": f"Bearer {token}"},
                        json={"submission": {"posted_grade": posted_grade}},
                    )
                    if resp.status_code in (200, 201):
                        sg.synced_at = datetime.utcnow()
                        pushed += 1
                    else:
                        failed += 1
                        logger.warning("apply-sync push failed (%d) for user %d", resp.status_code, action.canvas_user_id)
                except Exception as e:
                    failed += 1
                    logger.error("apply-sync push error for user %d: %s", action.canvas_user_id, e)

            elif action.direction == "pull":
                if not action.grade:
                    continue
                sg = db.query(SpeedGraderGrade).filter(
                    SpeedGraderGrade.canvas_course_id == course.canvas_course_id,
                    SpeedGraderGrade.canvas_assignment_id == assignment.canvas_assignment_id,
                    SpeedGraderGrade.canvas_user_id == action.canvas_user_id,
                ).first()
                if sg:
                    sg.grade = action.grade
                    sg.synced_at = datetime.utcnow()
                else:
                    db.add(SpeedGraderGrade(
                        canvas_course_id=course.canvas_course_id,
                        canvas_assignment_id=assignment.canvas_assignment_id,
                        canvas_user_id=action.canvas_user_id,
                        grade=action.grade,
                        synced_at=datetime.utcnow(),
                    ))
                pulled += 1

            await asyncio.sleep(RATE_LIMIT_DELAY)

    db.commit()
    return {"pushed": pushed, "pulled": pulled, "failed": failed}


@router.post("/courses/{course_id}/speedgrader/sync")
async def sync_to_canvas(course_id: int, db: Session = Depends(get_db)):
    """Push all unsynced local grades + comments to Canvas."""
    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token or token == "your_canvas_api_token_here":
        raise HTTPException(status_code=400, detail="Canvas API token not configured")

    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    unsynced = (
        db.query(SpeedGraderGrade)
        .filter(
            SpeedGraderGrade.canvas_course_id == course.canvas_course_id,
            SpeedGraderGrade.synced_at.is_(None),
            SpeedGraderGrade.grade.isnot(None),
        )
        .all()
    )

    if not unsynced:
        return {"synced": 0, "failed": 0, "message": "No unsynced grades"}

    results = []
    async with httpx.AsyncClient(timeout=15.0) as client:
        for sg in unsynced:
            try:
                grade_map = {"P": "pass", "NP": "fail", "I": "incomplete"}
                posted_grade = grade_map.get(sg.grade, "fail")
                payload = {
                    "submission": {
                        "posted_grade": posted_grade,
                    }
                }

                resp = await client.put(
                    f"{CANVAS_BASE_URL}/courses/{course.canvas_course_id}"
                    f"/assignments/{sg.canvas_assignment_id}"
                    f"/submissions/{sg.canvas_user_id}",
                    headers={"Authorization": f"Bearer {token}"},
                    json=payload,
                )

                status = "synced" if resp.status_code in (200, 201) else "failed"

                if sg.comment and status == "synced":
                    comment_resp = await client.put(
                        f"{CANVAS_BASE_URL}/courses/{course.canvas_course_id}"
                        f"/assignments/{sg.canvas_assignment_id}"
                        f"/submissions/{sg.canvas_user_id}",
                        headers={"Authorization": f"Bearer {token}"},
                        json={"comment": {"text_comment": sg.comment}},
                    )
                    if comment_resp.status_code not in (200, 201):
                        status = "grade_synced_comment_failed"

                if "synced" in status:
                    sg.synced_at = datetime.utcnow()

                results.append({"canvas_user_id": sg.canvas_user_id, "status": status})

            except Exception as e:
                logger.error("Sync failed for user %d: %s", sg.canvas_user_id, str(e))
                results.append({
                    "canvas_user_id": sg.canvas_user_id,
                    "status": "failed",
                    "error": str(e),
                })

            await asyncio.sleep(RATE_LIMIT_DELAY)

    db.commit()

    synced = len([r for r in results if "synced" in r["status"]])
    failed = len(results) - synced

    return {"synced": synced, "failed": failed, "results": results}


# --- File preview proxy: stream Canvas attachment through our server ---

from starlette.responses import StreamingResponse, HTMLResponse
import mammoth
import pypdf
import io


@router.get("/speedgrader/file-proxy")
async def file_proxy(url: str):
    """Proxy a Canvas file URL, adding auth. Returns the file for inline viewing."""
    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token:
        raise HTTPException(status_code=400, detail="Canvas API token not configured")

    # Only allow Canvas URLs
    canvas_host = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1").split("/api/")[0]
    if not url.startswith(canvas_host) and not url.startswith("https://instructure-uploads"):
        raise HTTPException(status_code=400, detail="Only Canvas URLs allowed")

    try:
        client = httpx.AsyncClient(timeout=30.0, follow_redirects=True)
        resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})
        content_type = resp.headers.get("content-type", "application/octet-stream")

        async def stream():
            yield resp.content
            await client.aclose()

        return StreamingResponse(
            stream(),
            media_type=content_type,
            headers={"Content-Disposition": "inline"},
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to fetch file: {e}")


@router.get("/speedgrader/docx-preview")
async def docx_preview(url: str):
    """Fetch a .docx from Canvas and return converted HTML for inline viewing."""
    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token:
        raise HTTPException(status_code=400, detail="Canvas API token not configured")

    canvas_host = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1").split("/api/")[0]
    if not url.startswith(canvas_host) and not url.startswith("https://instructure-uploads"):
        raise HTTPException(status_code=400, detail="Only Canvas URLs allowed")

    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})

            # Use macOS textutil for high-fidelity .docx → HTML conversion
            import tempfile
            with tempfile.TemporaryDirectory() as tmp:
                docx_path = os.path.join(tmp, "doc.docx")
                html_path = os.path.join(tmp, "doc.html")
                with open(docx_path, "wb") as f:
                    f.write(resp.content)

                proc = await asyncio.create_subprocess_exec(
                    "textutil", "-convert", "html", "-output", html_path, docx_path,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                await proc.communicate()

                if proc.returncode != 0 or not os.path.exists(html_path):
                    # Fallback to mammoth if textutil fails
                    result = mammoth.convert_to_html(io.BytesIO(resp.content))
                    return {"html": result.value}

                with open(html_path, "r", encoding="utf-8") as f:
                    html_content = f.read()

                # Extract just the body content (textutil produces a full HTML doc)
                import re as _re
                body_match = _re.search(r"<body[^>]*>(.*)</body>", html_content, _re.DOTALL)
                body_html = body_match.group(1) if body_match else html_content

                # Extract the inline styles from <head> to preserve formatting
                style_match = _re.search(r"(<style[^>]*>.*?</style>)", html_content, _re.DOTALL)
                style_block = style_match.group(1) if style_match else ""

                return {"html": style_block + body_html}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to convert docx: {e}")


@router.get("/speedgrader/pdf-text")
async def pdf_text(url: str):
    """Fetch a PDF from Canvas and extract its text content."""
    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token:
        raise HTTPException(status_code=400, detail="Canvas API token not configured")

    canvas_host = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1").split("/api/")[0]
    if not url.startswith(canvas_host) and not url.startswith("https://instructure-uploads"):
        raise HTTPException(status_code=400, detail="Only Canvas URLs allowed")

    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})
            reader = pypdf.PdfReader(io.BytesIO(resp.content))
            text = "\n".join(page.extract_text() or "" for page in reader.pages)
            return {"text": text.strip(), "pages": len(reader.pages)}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to extract PDF text: {e}")


# --- MIV Assist: Claude CLI (claude -p) for comment drafting ---

class AssistRequest(BaseModel):
    selected_text: Optional[str] = None
    include_assignment: bool = False
    assignment_description: Optional[str] = None
    assignment_name: Optional[str] = None
    prompt: str
    canvas_course_id: Optional[int] = None
    canvas_assignment_id: Optional[int] = None
    canvas_user_id: Optional[int] = None


@router.post("/speedgrader/assist")
async def ai_assist(req: AssistRequest, db: Session = Depends(get_db)):
    """Generate a comment draft using Claude CLI (claude -p).

    Uses the local Claude Code subscription — no API key needed.
    The instructor manually selects text, so no automated PII pipeline is needed.
    """
    if not req.prompt.strip():
        raise HTTPException(status_code=400, detail="No prompt provided")

    # Build the prompt for Claude CLI
    parts = [
        "You are drafting a short feedback comment from an instructor to an undergraduate student "
        "doing an international internship. This is intercultural reflection writing, not an academic paper.\n\n"
        "Voice rules:\n"
        "- Sound like a real person writing a quick comment, not a teaching assistant filling out a rubric.\n"
        "- 2-3 sentences max. Be brief.\n"
        "- Warm but not saccharine. Direct but not harsh.\n"
        "- If the student is funny or casual, mirror that energy.\n"
        "- Use contractions. Use fragments if natural. Start with a reaction to what they wrote, not a judgment of it.\n"
        "- ONE specific thing to add or think about — frame it as curiosity, not correction.\n"
        "- Never use phrases like: 'strong job', 'watch your tone', 'revise to describe', 'well done covering', "
        "'consider adding', 'it would strengthen'. These are dead giveaways of AI writing.\n"
        "- Think: what would you actually type in a comment box at 10pm while grading?\n\n"
        "Output ONLY the comment text. No labels, no markdown."
    ]

    if req.include_assignment and req.assignment_description:
        parts.append(f'\n\nAssignment instructions:\n---\n{req.assignment_description}\n---')
    elif req.assignment_name:
        parts.append(f'\nAssignment: "{req.assignment_name}"')

    if req.selected_text and req.selected_text.strip():
        parts.append(f'\n\nSelected passage from student submission:\n---\n{req.selected_text}\n---')

    parts.append(f"\n\nInstructor's request: {req.prompt}")

    full_prompt = "\n".join(parts)

    try:
        # Clear CLAUDECODE env var to avoid nested-session detection
        cli_env = {k: v for k, v in os.environ.items() if k != "CLAUDECODE"}

        proc = await asyncio.create_subprocess_exec(
            "claude", "-p", "--model", "sonnet",
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=cli_env,
        )
        stdout, stderr = await asyncio.wait_for(
            proc.communicate(input=full_prompt.encode()),
            timeout=60.0,
        )

        if proc.returncode != 0:
            err_msg = stderr.decode().strip() if stderr else "Claude CLI failed"
            logger.error("Claude CLI error (rc=%d): %s", proc.returncode, err_msg)
            raise HTTPException(status_code=503, detail=f"Claude CLI error: {err_msg}")

        draft = stdout.decode().strip()
        if not draft:
            raise HTTPException(status_code=503, detail="Claude CLI returned empty response")

        # Log to activity table
        prompt_tokens_est = len(full_prompt.split())  # rough word-based estimate
        response_tokens_est = len(draft.split())
        log_entry = MIVActivityLog(
            canvas_course_id=req.canvas_course_id or 0,
            canvas_assignment_id=req.canvas_assignment_id or 0,
            assignment_name=req.assignment_name,
            canvas_user_id=req.canvas_user_id,
            prompt=req.prompt,
            selected_text=req.selected_text if req.selected_text else None,
            include_assignment=req.include_assignment,
            response=draft,
            tokens_estimated=prompt_tokens_est + response_tokens_est,
        )
        db.add(log_entry)
        db.commit()

        return {"draft": draft, "model": "claude-cli (MIV)"}

    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Claude CLI timed out (60s)")
    except FileNotFoundError:
        raise HTTPException(
            status_code=503,
            detail="Claude CLI not found. Make sure 'claude' is installed and in PATH."
        )


@router.get("/speedgrader/miv-log")
def get_miv_log(limit: int = 100, db: Session = Depends(get_db)):
    """Get recent MIV activity log entries."""
    entries = (
        db.query(MIVActivityLog)
        .order_by(MIVActivityLog.created_at.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": e.id,
            "canvas_course_id": e.canvas_course_id,
            "canvas_assignment_id": e.canvas_assignment_id,
            "assignment_name": e.assignment_name,
            "canvas_user_id": e.canvas_user_id,
            "prompt": e.prompt,
            "selected_text": e.selected_text[:100] + "..." if e.selected_text and len(e.selected_text) > 100 else e.selected_text,
            "include_assignment": e.include_assignment,
            "response": e.response,
            "tokens_estimated": e.tokens_estimated,
            "created_at": str(e.created_at),
        }
        for e in entries
    ]


