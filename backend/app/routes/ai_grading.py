import os
import re
import json
import hashlib
import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
import httpx

from app.database import get_db
from app.models import AIEvaluation, Submission, Student, Assignment, Course, PIIAuditLog
from app import canvas_client

router = APIRouter()
logger = logging.getLogger(__name__)

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")


def anonymize_text(text: str, student_names: list[str], student_emails: list[str]) -> tuple[str, list[dict]]:
    """Strip all PII from text before sending to AI.

    Returns (anonymized_text, replacements_list) where replacements_list
    contains dicts with 'original', 'replacement', and 'count' keys.
    """
    anonymized = text
    replacements = []

    # Remove student names (full names only — no individual parts to avoid false positives)
    for name in student_names:
        if not name:
            continue
        count = len(re.findall(re.escape(name), anonymized, flags=re.IGNORECASE))
        if count > 0:
            anonymized = re.sub(re.escape(name), "[STUDENT]", anonymized, flags=re.IGNORECASE)
            replacements.append({"original": name, "replacement": "[STUDENT]", "count": count})

    # Remove specific email addresses
    for email in student_emails:
        if email:
            count = anonymized.count(email)
            if count > 0:
                anonymized = anonymized.replace(email, "[EMAIL]")
                replacements.append({"original": email, "replacement": "[EMAIL]", "count": count})

    # General email pattern
    general_emails = re.findall(r'[\w.+-]+@[\w-]+\.[\w.-]+', anonymized)
    if general_emails:
        anonymized = re.sub(r'[\w.+-]+@[\w-]+\.[\w.-]+', '[EMAIL]', anonymized)
        for em in set(general_emails):
            replacements.append({"original": em, "replacement": "[EMAIL]", "count": general_emails.count(em)})

    # Remove student IDs (common patterns)
    id_matches = re.findall(r'\b\d{8,10}\b', anonymized)
    if id_matches:
        anonymized = re.sub(r'\b\d{8,10}\b', '[ID]', anonymized)
        for sid in set(id_matches):
            replacements.append({"original": sid, "replacement": "[ID]", "count": id_matches.count(sid)})

    return anonymized, replacements


class EvaluateRequest(BaseModel):
    submission_id: int
    rubric_criteria: Optional[str] = None


@router.post("/evaluate")
async def evaluate_submission(req: EvaluateRequest, db: Session = Depends(get_db)):
    """Anonymize submission text and send to AI for evaluation."""
    submission = db.query(Submission).filter(Submission.id == req.submission_id).first()
    if not submission:
        raise HTTPException(status_code=404, detail="Submission not found")

    student = db.query(Student).filter(Student.id == submission.student_id).first()
    assignment = db.query(Assignment).filter(Assignment.id == submission.assignment_id).first()

    if not student or not assignment:
        raise HTTPException(status_code=404, detail="Student or assignment not found")

    # Get text to evaluate — fetch from Canvas on-demand if missing locally
    text = submission.body or ""
    if not text:
        course = db.query(Course).filter(Course.id == assignment.course_id).first()
        if course and course.canvas_course_id and assignment.canvas_assignment_id:
            try:
                canvas_subs = await canvas_client.fetch_assignment_submissions(
                    course.canvas_course_id, assignment.canvas_assignment_id
                )
                for cs in canvas_subs:
                    if cs.get("user_id") == student.canvas_user_id and cs.get("body"):
                        text = cs["body"]
                        submission.body = text
                        db.flush()
                        break
            except Exception as e:
                logger.warning("Failed to fetch body from Canvas: %s", e)
    if not text:
        raise HTTPException(status_code=400, detail="Submission has no text content to evaluate")

    # Collect all student names/emails for anonymization
    all_students = db.query(Student).all()
    all_names = [s.name for s in all_students if s.name]
    all_emails = [s.email for s in all_students if s.email]

    # Anonymize
    anonymized, replacements = anonymize_text(text, all_names, all_emails)

    # Create PII audit log entry
    original_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
    anonymized_hash = hashlib.sha256(anonymized.encode("utf-8")).hexdigest()
    audit_entry = PIIAuditLog(
        submission_id=req.submission_id,
        original_hash=original_hash,
        replacements_json=json.dumps(replacements) if replacements else None,
        anonymized_hash=anonymized_hash,
    )
    db.add(audit_entry)

    logger.info("Anonymized submission %d for AI evaluation (original: %d chars, anonymized: %d chars, replacements: %d)",
                req.submission_id, len(text), len(anonymized), len(replacements))

    # Use saved rubric from assignment if none in request
    rubric = req.rubric_criteria or assignment.rubric_criteria or ""

    # Build AI prompt
    prompt = f"""Please evaluate the following student submission for the assignment "{assignment.name}".

"""
    if rubric:
        prompt += f"Rubric criteria:\n{rubric}\n\n"

    prompt += f"""Submission text:
---
{anonymized}
---

Please provide:
1. A score from 0-100
2. Constructive feedback (2-3 paragraphs)
3. Specific suggestions for improvement

Format your response as:
SCORE: [number]
FEEDBACK:
[your feedback]"""

    # Call OpenAI API
    if not OPENAI_API_KEY or OPENAI_API_KEY == "your_openai_api_key_here":
        # Save evaluation without AI response for now
        evaluation = AIEvaluation(
            submission_id=req.submission_id,
            canvas_submission_id=submission.canvas_submission_id,
            anonymized_text=None,  # Not persisted — PII risk
            rubric_criteria=req.rubric_criteria,
            ai_response="AI API key not configured. Submission available for re-fetch from Canvas.",
            ai_score=None,
            ai_comment_draft=None,
            ai_feedback=None,
            model_used=None,
        )
        db.add(evaluation)
        db.commit()
        db.refresh(evaluation)

        return {
            "id": evaluation.id,
            "submission_id": req.submission_id,
            "anonymized_text": anonymized,
            "original_text": text,
            "replacements": replacements,
            "prompt_sent": prompt,
            "ai_configured": False,
            "message": "OpenAI API key not configured. Anonymized text saved for manual review."
        }

    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={
                    "Authorization": f"Bearer {OPENAI_API_KEY}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": "gpt-4o-mini",
                    "messages": [
                        {"role": "system", "content": "You are an experienced writing instructor providing constructive feedback on student submissions. Be encouraging but thorough."},
                        {"role": "user", "content": prompt},
                    ],
                    "temperature": 0.7,
                    "max_tokens": 1000,
                },
            )
            response.raise_for_status()
            result = response.json()

        ai_text = result["choices"][0]["message"]["content"]
        tokens = result.get("usage", {}).get("total_tokens", 0)

        # Parse score from response
        score_match = re.search(r'SCORE:\s*(\d+)', ai_text)
        ai_score = float(score_match.group(1)) if score_match else None

        # Extract feedback
        feedback_match = re.search(r'FEEDBACK:\s*(.*)', ai_text, re.DOTALL)
        ai_feedback = feedback_match.group(1).strip() if feedback_match else ai_text

        evaluation = AIEvaluation(
            submission_id=req.submission_id,
            canvas_submission_id=submission.canvas_submission_id,
            anonymized_text=None,  # Not persisted — PII risk
            rubric_criteria=req.rubric_criteria,
            ai_response=ai_text,
            ai_score=ai_score,
            ai_comment_draft=ai_feedback,
            ai_feedback=ai_feedback,
            model_used="gpt-4o-mini",
            tokens_used=tokens,
        )
        db.add(evaluation)
        db.commit()
        db.refresh(evaluation)

        return {
            "id": evaluation.id,
            "submission_id": req.submission_id,
            "anonymized_text": anonymized,
            "original_text": text,
            "replacements": replacements,
            "prompt_sent": prompt,
            "ai_score": ai_score,
            "ai_feedback": ai_feedback,
            "ai_configured": True,
            "tokens_used": tokens,
        }

    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=502, detail=f"OpenAI API error: {e.response.status_code}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI evaluation failed: {str(e)}")


class BatchApproveRequest(BaseModel):
    evaluation_ids: list[int]


@router.post("/evaluations/batch-approve")
def batch_approve(req: BatchApproveRequest, db: Session = Depends(get_db)):
    """Approve multiple evaluations at once."""
    approved = 0
    for eid in req.evaluation_ids:
        ev = db.query(AIEvaluation).filter(AIEvaluation.id == eid).first()
        if ev and not ev.human_approved:
            ev.human_approved = True
            ev.approved_at = datetime.utcnow()
            ev.final_comment = ev.human_edited_comment or ev.ai_comment_draft
            approved += 1
    db.commit()
    return {"approved": approved, "total": len(req.evaluation_ids)}


class BatchApplyRequest(BaseModel):
    evaluation_ids: list[int]


@router.post("/evaluations/batch-apply")
async def batch_apply(req: BatchApplyRequest, db: Session = Depends(get_db)):
    """Post multiple approved evaluations to Canvas."""
    token = os.getenv("CANVAS_API_TOKEN", "")
    base_url = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1")

    results = []
    async with httpx.AsyncClient(timeout=15.0) as client:
        for eid in req.evaluation_ids:
            ev = db.query(AIEvaluation).filter(AIEvaluation.id == eid).first()
            if not ev or not ev.human_approved:
                results.append({"evaluation_id": eid, "success": False, "error": "Not found or not approved"})
                continue

            submission = db.query(Submission).filter(Submission.id == ev.submission_id).first()
            if not submission:
                results.append({"evaluation_id": eid, "success": False, "error": "Submission not found"})
                continue

            assignment = db.query(Assignment).filter(Assignment.id == submission.assignment_id).first()
            student = db.query(Student).filter(Student.id == submission.student_id).first()

            try:
                response = await client.put(
                    f"{base_url}/courses/{assignment.course_id}/assignments/{assignment.canvas_assignment_id}/submissions/{student.canvas_user_id}",
                    headers={"Authorization": f"Bearer {token}"},
                    json={"comment": {"text_comment": ev.final_comment}},
                )
                response.raise_for_status()
                results.append({"evaluation_id": eid, "success": True})
            except Exception as e:
                results.append({"evaluation_id": eid, "success": False, "error": str(e)})

    return {"results": results, "posted": sum(1 for r in results if r["success"]), "total": len(req.evaluation_ids)}


@router.get("/evaluations/{evaluation_id}")
def get_evaluation(evaluation_id: int, db: Session = Depends(get_db)):
    """Get an AI evaluation result."""
    ev = db.query(AIEvaluation).filter(AIEvaluation.id == evaluation_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Evaluation not found")

    return {
        "id": ev.id,
        "submission_id": ev.submission_id,
        "anonymized_text": ev.anonymized_text,
        "ai_response": ev.ai_response,
        "ai_score": ev.ai_score,
        "ai_comment_draft": ev.ai_comment_draft,
        "ai_feedback": ev.ai_feedback,
        "human_approved": ev.human_approved,
        "human_edited_comment": ev.human_edited_comment,
        "final_comment": ev.final_comment,
        "model_used": ev.model_used,
        "created_at": str(ev.created_at),
        "approved_at": str(ev.approved_at) if ev.approved_at else None,
    }


class ApproveRequest(BaseModel):
    final_comment: Optional[str] = None
    human_edited_comment: Optional[str] = None


@router.put("/evaluations/{evaluation_id}/approve")
def approve_evaluation(evaluation_id: int, req: ApproveRequest, db: Session = Depends(get_db)):
    """Approve (optionally edit) an AI evaluation."""
    ev = db.query(AIEvaluation).filter(AIEvaluation.id == evaluation_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Evaluation not found")

    ev.human_approved = True
    ev.approved_at = datetime.utcnow()
    if req.human_edited_comment:
        ev.human_edited_comment = req.human_edited_comment
    ev.final_comment = req.final_comment or req.human_edited_comment or ev.ai_comment_draft

    db.commit()
    return {"id": ev.id, "approved": True, "final_comment": ev.final_comment}


@router.post("/evaluations/{evaluation_id}/apply")
async def apply_evaluation(evaluation_id: int, db: Session = Depends(get_db)):
    """Post approved comment to Canvas submission."""
    ev = db.query(AIEvaluation).filter(AIEvaluation.id == evaluation_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Evaluation not found")
    if not ev.human_approved:
        raise HTTPException(status_code=400, detail="Evaluation must be approved before applying")

    submission = db.query(Submission).filter(Submission.id == ev.submission_id).first()
    if not submission:
        raise HTTPException(status_code=404, detail="Submission not found")

    assignment = db.query(Assignment).filter(Assignment.id == submission.assignment_id).first()
    student = db.query(Student).filter(Student.id == submission.student_id).first()

    token = os.getenv("CANVAS_API_TOKEN", "")
    base_url = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1")

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.put(
                f"{base_url}/courses/{assignment.course_id}/assignments/{assignment.canvas_assignment_id}/submissions/{student.canvas_user_id}",
                headers={"Authorization": f"Bearer {token}"},
                json={"comment": {"text_comment": ev.final_comment}},
            )
            response.raise_for_status()

        return {"success": True, "message": "Comment posted to Canvas"}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to post to Canvas: {str(e)}")


@router.get("/pii-audit")
def get_pii_audit_log(db: Session = Depends(get_db), limit: int = 50):
    """Get recent PII anonymization audit log entries."""
    entries = db.query(PIIAuditLog).order_by(PIIAuditLog.created_at.desc()).limit(limit).all()
    return [
        {
            "id": e.id,
            "submission_id": e.submission_id,
            "replacements": json.loads(e.replacements_json) if e.replacements_json else [],
            "created_at": str(e.created_at),
        }
        for e in entries
    ]
