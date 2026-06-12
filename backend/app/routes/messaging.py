import os
import re
import io
import csv
import asyncio
import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session, joinedload
from pydantic import BaseModel
import httpx

from app.database import get_db
from app.models import MessageTemplate, MessageSent, Student, Enrollment, Course, Term

router = APIRouter()
logger = logging.getLogger(__name__)

CANVAS_BASE_URL = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1")
RATE_LIMIT_DELAY = 0.4

# Default templates seeded on first request
DEFAULT_TEMPLATES = [
    {
        "name": "Welcome",
        "subject": "Welcome to [COURSE_NAME]!",
        "body_template": "Hi [STUDENT_NAME],\n\nWelcome to your course! We're excited to have you. Please review the syllabus and reach out if you have any questions.\n\nBest regards,\nYour Instructor",
        "course_type": None,
    },
    {
        "name": "Pass Notification",
        "subject": "Congratulations — You've Passed!",
        "body_template": "Hi [STUDENT_NAME],\n\nGreat news! You have completed [MODULES_COMPLETED] modules and earned a passing grade. Congratulations on your hard work!\n\nBest regards,\nYour Instructor",
        "course_type": "188",
    },
    {
        "name": "Missing Work Notice",
        "subject": "Missing Assignments — Action Needed",
        "body_template": "Hi [STUDENT_NAME],\n\nI noticed you have some incomplete assignments:\n\n[MISSING_ASSIGNMENTS]\n\nYou've completed [MODULES_COMPLETED] of [MODULES_NEEDED] required modules. The semester due date is [SEMESTER_DUE_DATE]. Please submit your missing work as soon as possible.\n\nLet me know if you need any help!\n\nBest regards,\nYour Instructor",
        "course_type": "188",
    },
    {
        "name": "Final Notice",
        "subject": "Final Reminder — Incomplete Assignments",
        "body_template": "Hello [STUDENT_NAME],\n\nI'm writing with a final update on your progress in [COURSE_CODE].\n\nAs of today, you still have outstanding work and are not currently passing. Here's what's missing:\n\n[MISSING_ASSIGNMENTS]\n\nYou've completed [MODULES_COMPLETED] of [MODULES_NEEDED] required modules. You have until [DEADLINE_DATE] to get this work in — there's no penalty for late submissions, so please take advantage of this window.\n\nIf something is preventing you from finishing by the deadline, reach out and we can talk about options. I want to help you finish successfully.\n\nBest,\n[INSTRUCTOR_NAME]",
        "course_type": "188",
    },
    {
        "name": "Verification Status",
        "subject": "Your Current Progress",
        "body_template": "Hi [STUDENT_NAME],\n\nHere's a quick update on your progress:\n\n- Modules completed: [MODULES_COMPLETED] of [MODULES_NEEDED]\n\nKeep up the great work!\n\nBest regards,\nYour Instructor",
        "course_type": "188",
    },
    {
        "name": "Halfway — Failing Notice",
        "subject": "Important: Your Progress in [COURSE_NAME]",
        "body_template": "Hi [STUDENT_NAME],\n\nWe're now [TERM_PROGRESS] through the term, and I wanted to reach out because your current progress puts you at risk of not passing.\n\nHere's where you stand:\n- Modules completed: [MODULES_COMPLETED] of [MODULES_NEEDED] needed to pass\n- Weeks remaining: [WEEKS_REMAINING]\n\nIncomplete work:\n[MISSING_ASSIGNMENTS]\n\nYou still have time to get back on track, but it will take consistent effort from here on out. I'd encourage you to focus on completing one module at a time.\n\nPlease don't hesitate to reach out if you're facing challenges — I'm here to help you succeed.\n\nBest regards,\n[INSTRUCTOR_NAME]",
        "course_type": "188",
    },
]


def seed_defaults(db: Session):
    """Seed default templates if none exist."""
    count = db.query(MessageTemplate).count()
    if count == 0:
        for t in DEFAULT_TEMPLATES:
            db.add(MessageTemplate(
                name=t["name"],
                subject=t["subject"],
                body_template=t["body_template"],
                course_type=t["course_type"],
            ))
        db.commit()


class TemplateCreate(BaseModel):
    name: str
    subject: str
    body_template: str
    template_variables_json: Optional[str] = None
    course_type: Optional[str] = None


class TemplateUpdate(BaseModel):
    name: Optional[str] = None
    subject: Optional[str] = None
    body_template: Optional[str] = None
    course_type: Optional[str] = None


@router.get("/message-templates")
def list_templates(db: Session = Depends(get_db)):
    seed_defaults(db)
    templates = db.query(MessageTemplate).all()
    return [
        {
            "id": t.id,
            "name": t.name,
            "subject": t.subject,
            "body_template": t.body_template,
            "template_variables_json": t.template_variables_json,
            "course_type": t.course_type,
            "created_at": str(t.created_at),
            "updated_at": str(t.updated_at),
        }
        for t in templates
    ]


@router.post("/message-templates")
def create_template(template: TemplateCreate, db: Session = Depends(get_db)):
    db_template = MessageTemplate(
        name=template.name,
        subject=template.subject,
        body_template=template.body_template,
        template_variables_json=template.template_variables_json,
        course_type=template.course_type,
    )
    db.add(db_template)
    db.commit()
    db.refresh(db_template)
    return {"id": db_template.id, "name": db_template.name}


@router.put("/message-templates/{template_id}")
def update_template(template_id: int, update: TemplateUpdate, db: Session = Depends(get_db)):
    t = db.query(MessageTemplate).filter(MessageTemplate.id == template_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Template not found")
    if update.name is not None:
        t.name = update.name
    if update.subject is not None:
        t.subject = update.subject
    if update.body_template is not None:
        t.body_template = update.body_template
    if update.course_type is not None:
        t.course_type = update.course_type
    db.commit()
    return {"id": t.id, "name": t.name, "message": "Template updated"}


@router.delete("/message-templates/{template_id}")
def delete_template(template_id: int, db: Session = Depends(get_db)):
    t = db.query(MessageTemplate).filter(MessageTemplate.id == template_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Template not found")
    db.delete(t)
    db.commit()
    return {"message": "Template deleted"}


class PreviewRequest(BaseModel):
    template_id: int
    student_id: int
    course_id: int


@router.post("/messages/preview")
def preview_message(req: PreviewRequest, db: Session = Depends(get_db)):
    """Preview a message with variable substitution for a specific student."""
    template = db.query(MessageTemplate).filter(MessageTemplate.id == req.template_id).first()
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")

    student = db.query(Student).filter(Student.id == req.student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    course = db.query(Course).filter(Course.id == req.course_id).first()

    # Compute student-specific variables
    from app.routes.grading import compute_module_completion, compute_grade_188
    enrollment = db.query(Enrollment).filter(
        Enrollment.student_id == req.student_id,
        Enrollment.course_id == req.course_id,
    ).first()

    # Compute term progress using 10-week instructional term
    import math
    term_progress_str = "halfway"
    weeks_remaining_str = "several weeks"
    term = None
    if course and course.term_id:
        term = db.query(Term).filter(Term.id == course.term_id).first()
        if term and term.start_date and term.end_date and term.start_date < term.end_date:
            today = datetime.now().date()
            elapsed_days = max(0, (today - term.start_date).days)
            instructional_weeks = 10  # UO quarter = 10 instructional weeks
            current_week = min(math.floor(elapsed_days / 7) + 1, instructional_weeks)
            remaining_weeks = max(0, instructional_weeks - current_week)
            term_progress_str = f"Week {current_week} of {instructional_weeks}"
            weeks_remaining_str = f"{remaining_weeks} week{'s' if remaining_weeks != 1 else ''}"

    # Compute semester due date from term end_date
    semester_due_date_str = "TBD"
    if course and course.term_id:
        if term and term.end_date:
            semester_due_date_str = term.end_date.strftime("%B %d, %Y")

    variables = {
        "[STUDENT_NAME]": student.name.split()[0] if student.name else "Student",
        "[COURSE_NAME]": course.name if course else "",
        "[COURSE_CODE]": (course.course_code.split("(")[0].strip() if course and course.course_code else (course.name if course else "")),
        "[MODULES_COMPLETED]": "0",
        "[MODULES_NEEDED]": "6",
        "[MODULES_REMAINING]": "6",
        "[MISSING_ASSIGNMENTS]": "None",
        "[TERM_PROGRESS]": term_progress_str,
        "[WEEKS_REMAINING]": weeks_remaining_str,
        "[SEMESTER_DUE_DATE]": semester_due_date_str,
    }

    if course and course.course_type == "188":
        from app.models import Assignment, Submission
        completed, all_mods = compute_module_completion(req.student_id, req.course_id, db)
        credit_hours = enrollment.credit_hours if enrollment else None
        grade_info = compute_grade_188(completed, all_mods, credit_hours)

        variables["[MODULES_COMPLETED]"] = str(grade_info["modules_completed"])
        variables["[MODULES_NEEDED]"] = str(grade_info["modules_needed"])
        variables["[MODULES_REMAINING]"] = str(grade_info["modules_needed"] - grade_info["modules_completed"])

        # Find missing assignments, grouped by module
        assignments = db.query(Assignment).filter(
            Assignment.course_id == req.course_id,
            Assignment.module_number.isnot(None),
        ).all()

        # Group missing pieces by module number
        missing_by_module = {}
        for a in assignments:
            sub = db.query(Submission).filter(
                Submission.student_id == req.student_id,
                Submission.assignment_id == a.id,
            ).first()
            if not sub or (sub.workflow_state in ("unsubmitted", None) and not sub.submitted_at):
                mod = a.module_number
                if mod not in missing_by_module:
                    missing_by_module[mod] = []
                # Extract piece type from assignment name
                name_lower = a.name.lower()
                if "reading" in name_lower or "writing" in name_lower:
                    piece = "Reading/Writing"
                elif "discussion" in name_lower:
                    piece = "Discussion"
                else:
                    piece = a.name.split(":")[-1].strip() if ":" in a.name else a.name
                if piece not in missing_by_module[mod]:
                    missing_by_module[mod].append(piece)

        missing_lines = []
        for mod in sorted(missing_by_module.keys()):
            pieces = ", ".join(missing_by_module[mod])
            missing_lines.append(f"- Module {mod}: {pieces}")

        variables["[MISSING_ASSIGNMENTS]"] = "\n".join(missing_lines) if missing_lines else "None"

    elif course and course.course_type == "488":
        from app.models import Assignment, Submission
        assignments = db.query(Assignment).filter(
            Assignment.course_id == req.course_id,
        ).all()

        submitted_count = 0
        missing = []
        for a in assignments:
            sub = db.query(Submission).filter(
                Submission.student_id == req.student_id,
                Submission.assignment_id == a.id,
            ).first()
            if not sub or (sub.workflow_state in ("unsubmitted", None) and not sub.submitted_at):
                # Clean up assignment name: strip leading number + dash
                name = a.name.strip()
                missing.append(name)
            else:
                submitted_count += 1

        total = len(assignments)
        variables["[MODULES_COMPLETED]"] = str(submitted_count)
        variables["[MODULES_NEEDED]"] = str(total)
        variables["[MODULES_REMAINING]"] = str(total - submitted_count)
        variables["[MISSING_ASSIGNMENTS]"] = "\n".join(missing) if missing else "None"

    # Substitute variables
    subject = template.subject
    body = template.body_template
    for var, val in variables.items():
        subject = subject.replace(var, val)
        body = body.replace(var, val)

    return {"subject": subject, "body": body, "student_name": student.name}


class SendRequest(BaseModel):
    student_ids: list[int]
    course_id: int
    template_id: int


@router.post("/messages/send-bulk")
async def send_bulk_messages(req: SendRequest, db: Session = Depends(get_db)):
    """Send messages to multiple students via Canvas Conversations API."""
    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token or token == "your_canvas_api_token_here":
        raise HTTPException(status_code=400, detail="Canvas API token not configured")

    template = db.query(MessageTemplate).filter(MessageTemplate.id == req.template_id).first()
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")

    results = []
    async with httpx.AsyncClient(timeout=15.0) as client:
        for student_id in req.student_ids:
            # Get preview for this student
            preview = preview_message(
                PreviewRequest(template_id=req.template_id, student_id=student_id, course_id=req.course_id),
                db
            )

            student = db.query(Student).filter(Student.id == student_id).first()
            if not student:
                continue

            # Send via Canvas Conversations API
            try:
                response = await client.post(
                    f"{CANVAS_BASE_URL}/conversations",
                    headers={"Authorization": f"Bearer {token}"},
                    data={
                        "recipients[]": str(student.canvas_user_id),
                        "subject": preview["subject"],
                        "body": preview["body"],
                        "force_new": "true",
                    },
                )

                status = "sent" if response.status_code in (200, 201) else "failed"
                conv_id = None
                if status == "sent":
                    resp_data = response.json()
                    if isinstance(resp_data, list) and resp_data:
                        conv_id = resp_data[0].get("id")

                # Log message (store canvas_user_id for cross-session lookups)
                msg = MessageSent(
                    student_id=student_id,
                    canvas_user_id=student.canvas_user_id,
                    course_id=req.course_id,
                    template_id=req.template_id,
                    subject=preview["subject"],
                    body=preview["body"],
                    channel="canvas_dm",
                    status=status,
                    canvas_conversation_id=conv_id,
                )
                db.add(msg)

                results.append({
                    "student_id": student_id,
                    "name": student.name,
                    "status": status,
                })

                logger.info("Message %s to canvas_user_id %d", status, student.canvas_user_id)

            except Exception as e:
                logger.error("Failed to send to canvas_user_id %s: %s", student.canvas_user_id, str(e))
                results.append({
                    "student_id": student_id,
                    "name": student.name if student else "Unknown",
                    "status": "failed",
                    "error": str(e),
                })

            await asyncio.sleep(RATE_LIMIT_DELAY)

    db.commit()
    return {"sent": len([r for r in results if r["status"] == "sent"]),
            "failed": len([r for r in results if r["status"] == "failed"]),
            "results": results}


@router.get("/students/{student_id}/messages")
def get_student_messages(student_id: int, db: Session = Depends(get_db)):
    """Get message history for a student."""
    messages = (
        db.query(MessageSent)
        .filter(MessageSent.student_id == student_id)
        .order_by(MessageSent.sent_at.desc())
        .all()
    )
    return [
        {
            "id": m.id,
            "subject": m.subject,
            "body": m.body,
            "channel": m.channel,
            "status": m.status,
            "template_id": m.template_id,
            "course_id": m.course_id,
            "sent_at": str(m.sent_at) if m.sent_at else None,
        }
        for m in messages
    ]


def _resolve_student_name(db: Session, canvas_user_id: int | None) -> str:
    """Resolve student name from ephemeral Student table, or fall back to Canvas ID."""
    if canvas_user_id:
        student = db.query(Student).filter(Student.canvas_user_id == canvas_user_id).first()
        if student:
            return student.name
        return f"Canvas User {canvas_user_id}"
    return "Unknown"


@router.get("/messages/history")
def get_message_history(
    course_id: Optional[int] = Query(None),
    student_id: Optional[int] = Query(None),
    status: Optional[str] = Query(None),
    limit: int = Query(100, le=500),
    offset: int = Query(0),
    db: Session = Depends(get_db),
):
    """Get paginated message history with optional filters."""
    query = db.query(MessageSent)

    if course_id:
        query = query.filter(MessageSent.course_id == course_id)
    if student_id:
        query = query.filter(MessageSent.student_id == student_id)
    if status:
        query = query.filter(MessageSent.status == status)

    total = query.count()
    messages = query.order_by(MessageSent.sent_at.desc()).offset(offset).limit(limit).all()

    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "messages": [
            {
                "id": m.id,
                "student_id": m.student_id,
                "student_name": _resolve_student_name(db, m.canvas_user_id),
                "canvas_user_id": m.canvas_user_id,
                "subject": m.subject,
                "body": m.body,
                "channel": m.channel,
                "status": m.status,
                "template_id": m.template_id,
                "course_id": m.course_id,
                "canvas_conversation_id": m.canvas_conversation_id,
                "has_content": bool(m.body),
                "sent_at": str(m.sent_at) if m.sent_at else None,
            }
            for m in messages
        ],
    }


@router.get("/messages/history/export")
def export_message_history(
    course_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
):
    """Export message history as CSV."""
    query = db.query(MessageSent)
    if course_id:
        query = query.filter(MessageSent.course_id == course_id)

    messages = query.order_by(MessageSent.sent_at.desc()).all()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["ID", "Canvas User ID", "Subject", "Status", "Channel", "Canvas Conversation ID", "Sent At"])

    for m in messages:
        writer.writerow([
            m.id,
            m.canvas_user_id or "",
            m.subject or "(purged — view in Canvas)",
            m.status,
            m.channel,
            m.canvas_conversation_id or "",
            str(m.sent_at) if m.sent_at else "",
        ])

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=message_history_{datetime.utcnow().strftime('%Y%m%d')}.csv"},
    )


@router.get("/messages/{message_id}/content")
async def get_message_content(message_id: int, db: Session = Depends(get_db)):
    """Fetch message content from Canvas conversation (on-demand, no local storage).

    If body is still cached locally (same session), returns it directly.
    Otherwise fetches from Canvas using the stored conversation ID.
    """
    msg = db.query(MessageSent).filter(MessageSent.id == message_id).first()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    # If body is still cached from this session, return it
    if msg.body:  # falsy for both None and empty string
        return {
            "id": msg.id,
            "subject": msg.subject,
            "body": msg.body,
            "source": "local",
        }

    # Fetch from Canvas
    if not msg.canvas_conversation_id:
        return {
            "id": msg.id,
            "subject": None,
            "body": None,
            "source": "unavailable",
            "message": "No Canvas conversation ID stored for this message",
        }

    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token or token == "your_canvas_api_token_here":
        raise HTTPException(status_code=400, detail="Canvas API token not configured")

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(
                f"{CANVAS_BASE_URL}/conversations/{msg.canvas_conversation_id}",
                headers={"Authorization": f"Bearer {token}"},
            )
            response.raise_for_status()
            data = response.json()

            subject = data.get("subject", "")
            # Canvas returns messages array; our sent message is typically the first/only one
            messages = data.get("messages", [])
            body = messages[0].get("body", "") if messages else data.get("last_message", "")

            return {
                "id": msg.id,
                "subject": subject,
                "body": body,
                "source": "canvas",
            }
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=502, detail=f"Canvas API error: {e.response.status_code}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch conversation: {str(e)}")
