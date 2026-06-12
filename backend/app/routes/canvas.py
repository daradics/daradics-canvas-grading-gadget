import os
import re
import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
import httpx

from app.database import get_db
from app.models import (
    Course, Student, Enrollment, AssignmentGroup, Assignment, Submission, Term,
    StudentSettings,
)
from app import canvas_client
from app.routes.speedgrader import _is_real_body

router = APIRouter()
logger = logging.getLogger(__name__)

CANVAS_BASE_URL = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1")


def get_canvas_token() -> str:
    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token or token == "your_canvas_api_token_here":
        raise HTTPException(
            status_code=400,
            detail="Canvas API token not configured. Set CANVAS_API_TOKEN in .env file."
        )
    return token


def get_canvas_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@router.post("/validate-token")
async def validate_token():
    """Validate the configured Canvas API token against the Canvas LMS API."""
    try:
        token = get_canvas_token()
    except HTTPException:
        return {
            "valid": False,
            "message": "Canvas API token not configured. Set CANVAS_API_TOKEN in your .env file."
        }

    try:
        async with httpx.AsyncClient() as client:
            response = await client.get(
                f"{CANVAS_BASE_URL}/users/self",
                headers=get_canvas_headers(token),
                timeout=10.0,
            )

        if response.status_code == 200:
            user_data = response.json()
            logger.info("Canvas API token validated for user: %s", user_data.get("name", "unknown"))
            return {
                "valid": True,
                "message": "Canvas API token is valid.",
                "user": {
                    "name": user_data.get("name"),
                    "id": user_data.get("id"),
                }
            }
        elif response.status_code == 401:
            return {"valid": False, "message": "Canvas API token is invalid or expired."}
        else:
            return {"valid": False, "message": f"Unexpected response from Canvas API (status {response.status_code})."}
    except httpx.TimeoutException:
        return {"valid": False, "message": "Canvas API request timed out."}
    except httpx.RequestError as e:
        return {"valid": False, "message": f"Could not connect to Canvas API: {str(e)}"}


@router.get("/courses")
async def fetch_canvas_courses():
    """Fetch available courses from Canvas API."""
    token = get_canvas_token()
    return await canvas_client.fetch_paginated(
        "/courses", params={"include[]": "term", "per_page": 50}
    )


class SyncRequest(BaseModel):
    canvas_course_ids: list[int]


def parse_assignment_type(name: str) -> Optional[str]:
    """Infer assignment type from name for 188 course assignments."""
    name_lower = name.lower()
    if "reading" in name_lower:
        return "reading"
    elif "writing" in name_lower:
        return "writing"
    elif "discussion" in name_lower:
        return "discussion"
    elif "report" in name_lower:
        return "report"
    return None


def parse_module_number(name: str) -> Optional[int]:
    """Extract module number from assignment name (e.g., 'Module 3 Writing')."""
    match = re.search(r'module\s*(\d+)', name, re.IGNORECASE)
    if match:
        return int(match.group(1))
    return None


def parse_datetime(dt_str: Optional[str]) -> Optional[datetime]:
    """Parse ISO datetime string from Canvas."""
    if not dt_str:
        return None
    try:
        return datetime.fromisoformat(dt_str.replace("Z", "+00:00"))
    except (ValueError, TypeError):
        return None


def _apply_student_settings(db: Session, canvas_course_id: int):
    """Apply persisted student settings (credit_hours, student_group) after a fresh sync."""
    settings = db.query(StudentSettings).filter(
        StudentSettings.canvas_course_id == canvas_course_id
    ).all()

    if not settings:
        return

    for s in settings:
        student = db.query(Student).filter(Student.canvas_user_id == s.canvas_user_id).first()
        if not student:
            continue
        enrollment = db.query(Enrollment).filter(
            Enrollment.student_id == student.id,
            Enrollment.course_id == db.query(Course.id).filter(
                Course.canvas_course_id == canvas_course_id
            ).scalar_subquery(),
        ).first()
        if enrollment:
            if s.credit_hours is not None:
                enrollment.credit_hours = s.credit_hours
            if s.student_group is not None:
                enrollment.student_group = s.student_group
            if s.metadata_json is not None:
                enrollment.metadata_json = s.metadata_json


@router.post("/sync")
async def sync_courses(req: SyncRequest, db: Session = Depends(get_db)):
    """Sync courses, enrollments, assignments, and submissions from Canvas.

    Data is ephemeral — it will be cleared on next app restart.
    Student settings (credit_hours, student_group) are preserved in student_settings table.
    """
    token = get_canvas_token()
    results = {}

    for canvas_course_id in req.canvas_course_ids:
        logger.info("=== Syncing course %d ===", canvas_course_id)
        course_result = {
            "students": 0, "enrollments": 0,
            "assignment_groups": 0, "assignments": 0, "submissions": 0,
        }

        try:
            # 1. Fetch and upsert course
            canvas_course = await canvas_client.fetch_course(canvas_course_id)
            course_name = canvas_course.get("name", "")
            course_code = canvas_course.get("course_code", "")

            # Determine course type from name
            course_type = None
            if "188" in course_name or "188" in course_code:
                course_type = "188"
            elif "488" in course_name or "488" in course_code:
                course_type = "488"

            # Upsert term from Canvas
            term_id = None
            canvas_term = canvas_course.get("term")
            if canvas_term and canvas_term.get("id"):
                canvas_term_id = canvas_term["id"]
                from datetime import date as date_type
                term_start = None
                term_end = None
                if canvas_term.get("start_at"):
                    try:
                        term_start = date_type.fromisoformat(canvas_term["start_at"][:10])
                    except (ValueError, TypeError):
                        pass
                if canvas_term.get("end_at"):
                    try:
                        term_end = date_type.fromisoformat(canvas_term["end_at"][:10])
                    except (ValueError, TypeError):
                        pass

                db_term = db.query(Term).filter(Term.canvas_term_id == canvas_term_id).first()
                if not db_term:
                    db_term = Term(
                        canvas_term_id=canvas_term_id,
                        name=canvas_term.get("name", f"Term {canvas_term_id}"),
                        start_date=term_start,
                        end_date=term_end,
                    )
                    db.add(db_term)
                    db.flush()
                else:
                    db_term.name = canvas_term.get("name", db_term.name)
                    if term_start:
                        db_term.start_date = term_start
                    if term_end:
                        db_term.end_date = term_end
                term_id = db_term.id

            db_course = db.query(Course).filter(
                Course.canvas_course_id == canvas_course_id
            ).first()

            if not db_course:
                db_course = Course(
                    canvas_course_id=canvas_course_id,
                    name=course_name,
                    course_code=course_code,
                    course_type=course_type,
                    term_id=term_id,
                )
                db.add(db_course)
                db.flush()
            else:
                db_course.name = course_name
                db_course.course_code = course_code
                db_course.course_type = course_type
                db_course.term_id = term_id

            # 2. Fetch and upsert enrollments + students
            logger.info("Fetching enrollments for course %d...", canvas_course_id)
            enrollments = await canvas_client.fetch_enrollments(canvas_course_id)

            for enr in enrollments:
                user_data = enr.get("user", {})
                canvas_user_id = user_data.get("id")
                if not canvas_user_id:
                    continue

                # Upsert student
                db_student = db.query(Student).filter(
                    Student.canvas_user_id == canvas_user_id
                ).first()

                if not db_student:
                    db_student = Student(
                        canvas_user_id=canvas_user_id,
                        name=user_data.get("name", "Unknown"),
                        sortable_name=user_data.get("sortable_name"),
                        email=user_data.get("login_id") or user_data.get("email"),
                    )
                    db.add(db_student)
                    db.flush()
                    course_result["students"] += 1
                else:
                    db_student.name = user_data.get("name", db_student.name)
                    db_student.sortable_name = user_data.get("sortable_name", db_student.sortable_name)

                # Upsert enrollment
                canvas_enrollment_id = enr.get("id")
                db_enrollment = db.query(Enrollment).filter(
                    Enrollment.canvas_enrollment_id == canvas_enrollment_id
                ).first()

                if not db_enrollment:
                    db_enrollment = Enrollment(
                        student_id=db_student.id,
                        course_id=db_course.id,
                        canvas_enrollment_id=canvas_enrollment_id,
                        role=enr.get("role", "student"),
                        enrollment_status=enr.get("enrollment_state", "active"),
                        current_score=enr.get("grades", {}).get("current_score"),
                        current_grade=enr.get("grades", {}).get("current_grade"),
                        final_score=enr.get("grades", {}).get("final_score"),
                        # final_grade is reserved for local instructor overrides —
                        # do NOT populate from Canvas (it would override computed grades)
                    )
                    db.add(db_enrollment)
                    course_result["enrollments"] += 1
                else:
                    db_enrollment.enrollment_status = enr.get("enrollment_state", db_enrollment.enrollment_status)
                    db_enrollment.current_score = enr.get("grades", {}).get("current_score")
                    db_enrollment.current_grade = enr.get("grades", {}).get("current_grade")
                    db_enrollment.final_score = enr.get("grades", {}).get("final_score")
                    # Don't overwrite final_grade — it's for local overrides only

            db.flush()

            # 3. Fetch and upsert assignment groups
            logger.info("Fetching assignment groups for course %d...", canvas_course_id)
            agroups = await canvas_client.fetch_assignment_groups(canvas_course_id)

            for ag in agroups:
                canvas_group_id = ag.get("id")
                db_ag = db.query(AssignmentGroup).filter(
                    AssignmentGroup.canvas_group_id == canvas_group_id
                ).first()

                if not db_ag:
                    db_ag = AssignmentGroup(
                        canvas_group_id=canvas_group_id,
                        course_id=db_course.id,
                        name=ag.get("name", "Unknown"),
                        group_weight=ag.get("group_weight", 0.0),
                        position=ag.get("position"),
                    )
                    db.add(db_ag)
                    course_result["assignment_groups"] += 1
                else:
                    db_ag.name = ag.get("name", db_ag.name)
                    db_ag.group_weight = ag.get("group_weight", db_ag.group_weight)
                    db_ag.position = ag.get("position", db_ag.position)

            db.flush()

            # 4. Fetch and upsert assignments
            logger.info("Fetching assignments for course %d...", canvas_course_id)
            assignments = await canvas_client.fetch_assignments(canvas_course_id)

            for asgn in assignments:
                canvas_assignment_id = asgn.get("id")
                asgn_name = asgn.get("name", "")

                # Find the assignment group FK
                canvas_ag_id = asgn.get("assignment_group_id")
                db_ag = db.query(AssignmentGroup).filter(
                    AssignmentGroup.canvas_group_id == canvas_ag_id
                ).first() if canvas_ag_id else None

                db_asgn = db.query(Assignment).filter(
                    Assignment.canvas_assignment_id == canvas_assignment_id
                ).first()

                assignment_type = parse_assignment_type(asgn_name)
                module_number = parse_module_number(asgn_name)

                if not db_asgn:
                    db_asgn = Assignment(
                        canvas_assignment_id=canvas_assignment_id,
                        course_id=db_course.id,
                        assignment_group_id=db_ag.id if db_ag else None,
                        name=asgn_name,
                        assignment_type=assignment_type,
                        module_number=module_number,
                        description=asgn.get("description"),
                        points_possible=asgn.get("points_possible", 0),
                        due_at=parse_datetime(asgn.get("due_at")),
                        submission_types=",".join(asgn.get("submission_types", [])),
                        discussion_topic_id=asgn.get("discussion_topic", {}).get("id") if asgn.get("discussion_topic") else None,
                        grading_type=asgn.get("grading_type", "points"),
                        published=asgn.get("published", True),
                        position=asgn.get("position"),
                    )
                    db.add(db_asgn)
                    course_result["assignments"] += 1
                else:
                    db_asgn.name = asgn_name
                    db_asgn.assignment_type = assignment_type
                    db_asgn.module_number = module_number
                    db_asgn.description = asgn.get("description")
                    db_asgn.points_possible = asgn.get("points_possible", 0)
                    db_asgn.due_at = parse_datetime(asgn.get("due_at"))
                    db_asgn.published = asgn.get("published", True)
                    db_asgn.discussion_topic_id = asgn.get("discussion_topic", {}).get("id") if asgn.get("discussion_topic") else db_asgn.discussion_topic_id
                    if db_ag:
                        db_asgn.assignment_group_id = db_ag.id

            db.flush()

            # 5. Fetch and upsert submissions
            logger.info("Fetching submissions for course %d...", canvas_course_id)
            submissions = await canvas_client.fetch_submissions(canvas_course_id)

            now = datetime.utcnow()
            for sub in submissions:
                canvas_submission_id = sub.get("id")
                canvas_assignment_id = sub.get("assignment_id")
                canvas_user_id = sub.get("user_id")

                # Look up local FKs
                db_asgn = db.query(Assignment).filter(
                    Assignment.canvas_assignment_id == canvas_assignment_id
                ).first()
                db_student = db.query(Student).filter(
                    Student.canvas_user_id == canvas_user_id
                ).first()

                if not db_asgn or not db_student:
                    continue

                db_sub = db.query(Submission).filter(
                    Submission.canvas_submission_id == canvas_submission_id
                ).first()

                # Filter out quiz metadata from body field
                raw_body = sub.get("body")
                clean_body = raw_body if _is_real_body(raw_body) else None

                if not db_sub:
                    db_sub = Submission(
                        canvas_submission_id=canvas_submission_id,
                        assignment_id=db_asgn.id,
                        student_id=db_student.id,
                        score=sub.get("score"),
                        grade=sub.get("grade"),
                        submitted_at=parse_datetime(sub.get("submitted_at")),
                        graded_at=parse_datetime(sub.get("graded_at")),
                        workflow_state=sub.get("workflow_state", "unsubmitted"),
                        submission_type=sub.get("submission_type"),
                        body=clean_body,
                        late=sub.get("late", False),
                        missing=sub.get("missing", False),
                        excused=sub.get("excused", False),
                        synced_at=now,
                    )
                    db.add(db_sub)
                    course_result["submissions"] += 1
                else:
                    db_sub.score = sub.get("score")
                    db_sub.grade = sub.get("grade")
                    db_sub.submitted_at = parse_datetime(sub.get("submitted_at"))
                    db_sub.graded_at = parse_datetime(sub.get("graded_at"))
                    db_sub.workflow_state = sub.get("workflow_state", db_sub.workflow_state)
                    db_sub.submission_type = sub.get("submission_type", db_sub.submission_type)
                    if clean_body:
                        db_sub.body = clean_body
                    db_sub.late = sub.get("late", False)
                    db_sub.missing = sub.get("missing", False)
                    db_sub.excused = sub.get("excused", False)
                    db_sub.synced_at = now

            # Apply persisted student settings (credit_hours, student_group)
            _apply_student_settings(db, canvas_course_id)

            # Update course last_synced_at
            db_course.last_synced_at = now
            db.commit()

            logger.info("Course %d sync complete: %s", canvas_course_id, course_result)
            results[str(canvas_course_id)] = {"status": "success", **course_result}

        except httpx.HTTPStatusError as e:
            db.rollback()
            logger.error("Canvas API error syncing course %d: %s", canvas_course_id, str(e))
            results[str(canvas_course_id)] = {
                "status": "error",
                "message": f"Canvas API error: {e.response.status_code}"
            }
        except Exception as e:
            db.rollback()
            logger.error("Error syncing course %d: %s", canvas_course_id, str(e))
            results[str(canvas_course_id)] = {
                "status": "error",
                "message": str(e)
            }

    # Auto-sync term dates from Dashboard academic calendar
    try:
        from app.routes.terms import sync_dates_from_dashboard
        term_sync = sync_dates_from_dashboard(db)
        logger.info("Term dates synced from Dashboard: %s", term_sync)
    except Exception as e:
        logger.warning("Could not sync term dates from Dashboard: %s", e)

    return {"sync_results": results}
