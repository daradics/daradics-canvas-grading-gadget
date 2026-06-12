from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func as sa_func
from sqlalchemy.orm import Session, joinedload
from pydantic import BaseModel
from typing import Optional
from datetime import date

from app.database import get_db
from app.models import AIEvaluation, Assignment, AssignmentGroup, Course, Enrollment, Student, Submission, Term

router = APIRouter()


def _get_term_week_progress(term_name: str) -> float | None:
    """Get instructional week progress (0.0–1.0) from Dashboard academic calendar files.

    Reads week-*.json files to find numbered instructional weeks (ignoring P, GR, etc.)
    and computes how far through the instructional period we are based on today's date.
    Returns None if no calendar data is found for the term.
    """
    import json, os, glob as globmod
    from datetime import datetime, timedelta

    calendars_dir = os.path.join(
        os.path.expanduser("~"), "Development", "Dashboard-of-our-Dreams",
        "src", "server", "data", "calendars"
    )
    if not os.path.isdir(calendars_dir):
        return None

    # Determine which season to match
    season_key = None
    for s in ["Spring", "Summer", "Fall", "Winter"]:
        if s.lower() in term_name.lower():
            season_key = s.lower()
            break
    if not season_key:
        return None

    # Find the most recent week file with academic calendar data for this term
    for filepath in sorted(globmod.glob(os.path.join(calendars_dir, "week-*.json")), reverse=True):
        try:
            with open(filepath) as f:
                data = json.load(f)
            terms_data = data.get("special", {}).get("academic_calendar", {}).get("terms", [])
            for td in terms_data:
                label = td.get("label", "")
                if season_key not in label.lower():
                    continue
                weeks = td.get("weeks", [])
                if not weeks:
                    continue

                # Filter to numbered instructional weeks only (not P, GR, etc.)
                current_year = date.today().year
                instructional = []
                for w in weeks:
                    try:
                        int(w["number"])
                        parts = w["date"].split("/")
                        week_start = date(current_year, int(parts[0]), int(parts[1]))
                        instructional.append(week_start)
                    except (ValueError, KeyError):
                        continue

                if not instructional:
                    continue

                term_start = instructional[0]
                # End of last instructional week = start of last week + 6 days
                term_end = instructional[-1] + timedelta(days=6)
                total_weeks = len(instructional)
                today = date.today()

                if today < term_start:
                    return 0.0
                if today > term_end:
                    return 1.0

                total_days = (term_end - term_start).days
                elapsed_days = (today - term_start).days
                return min(1.0, elapsed_days / total_days) if total_days > 0 else 1.0
        except (json.JSONDecodeError, KeyError):
            continue

    return None


@router.get("/courses/{course_id}/assignments")
def list_course_assignments(course_id: int, db: Session = Depends(get_db)):
    """Get all assignments for a course."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    assignments = (
        db.query(Assignment)
        .filter(Assignment.course_id == course_id)
        .order_by(Assignment.module_number, Assignment.position)
        .all()
    )

    return [
        {
            "id": a.id,
            "canvas_assignment_id": a.canvas_assignment_id,
            "name": a.name,
            "assignment_type": a.assignment_type,
            "module_number": a.module_number,
            "points_possible": a.points_possible,
            "due_at": str(a.due_at) if a.due_at else None,
            "grading_type": a.grading_type,
            "description": a.description,
            "published": a.published,
            "assignment_group_id": a.assignment_group_id,
        }
        for a in assignments
    ]


@router.get("/courses/{course_id}/assignment-groups")
def list_assignment_groups(course_id: int, db: Session = Depends(get_db)):
    """Get assignment groups for a course."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    groups = (
        db.query(AssignmentGroup)
        .filter(AssignmentGroup.course_id == course_id)
        .order_by(AssignmentGroup.position)
        .all()
    )

    return [
        {
            "id": g.id,
            "canvas_group_id": g.canvas_group_id,
            "name": g.name,
            "group_weight": g.group_weight,
            "position": g.position,
        }
        for g in groups
    ]


@router.get("/courses/{course_id}/completion-matrix")
def get_completion_matrix(course_id: int, db: Session = Depends(get_db)):
    """Get full module x student completion matrix."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    # Get all assignments for this course
    assignments = (
        db.query(Assignment)
        .filter(Assignment.course_id == course_id)
        .order_by(Assignment.module_number, Assignment.position)
        .all()
    )

    # Get all enrollments with students
    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id)
        .options(joinedload(Enrollment.student))
        .all()
    )

    # Get all submissions for this course's assignments
    assignment_ids = [a.id for a in assignments]
    student_ids = [e.student_id for e in enrollments]

    submissions = (
        db.query(Submission)
        .filter(
            Submission.assignment_id.in_(assignment_ids),
            Submission.student_id.in_(student_ids),
        )
        .all()
    ) if assignment_ids and student_ids else []

    # Build submission lookup: (student_id, assignment_id) -> submission
    sub_lookup = {}
    for s in submissions:
        sub_lookup[(s.student_id, s.assignment_id)] = {
            "submitted": s.workflow_state not in ("unsubmitted", None) or s.submitted_at is not None,
            "score": s.score,
            "workflow_state": s.workflow_state,
            "late": s.late,
            "missing": s.missing,
            "excused": s.excused,
        }

    # Build assignment columns
    assignment_cols = [
        {
            "id": a.id,
            "name": a.name,
            "assignment_type": a.assignment_type,
            "module_number": a.module_number,
        }
        for a in assignments
    ]

    # Compute modules for 188 courses
    modules = set()
    for a in assignments:
        if a.module_number:
            modules.add(a.module_number)
    modules = sorted(modules)

    # Compute term progress once — prefer academic calendar weeks over raw Canvas dates
    term = course.term
    term_progress = None
    if term:
        term_progress = _get_term_week_progress(term.name)
    if term_progress is None and term and term.start_date and term.end_date and term.start_date < term.end_date:
        # Fallback to raw Canvas term dates
        total_days = (term.end_date - term.start_date).days
        elapsed_days = max(0, min((date.today() - term.start_date).days, total_days))
        term_progress = elapsed_days / total_days

    # Build student rows
    students = []
    for e in enrollments:
        student = e.student
        row = {
            "student_id": student.id,
            "name": student.name,
            "sortable_name": student.sortable_name,
            "enrollment_id": e.id,
            "credit_hours": e.credit_hours,
            "cells": {},
            "modules_completed": 0,
            "total_modules": len(modules) if modules else 0,
        }

        # Fill cells for each assignment
        for a in assignments:
            cell = sub_lookup.get((student.id, a.id))
            row["cells"][str(a.id)] = cell or {
                "submitted": False,
                "score": None,
                "workflow_state": "unsubmitted",
                "late": False,
                "missing": False,
                "excused": False,
            }

        # Compute module completion (all tasks in module submitted = complete)
        for mod_num in modules:
            mod_assignments = [a for a in assignments if a.module_number == mod_num]
            if mod_assignments and all(
                sub_lookup.get((student.id, a.id), {}).get("submitted", False)
                for a in mod_assignments
            ):
                row["modules_completed"] += 1

        # Status categorization — pace-aware using term progress
        if course.course_type == "188":
            needed = 6 if e.credit_hours in (1, 4) or e.credit_hours is None else 3
            row["modules_needed"] = needed
            completed = row["modules_completed"]
        else:
            # 488: count individual assignment completions
            total_assignments = len(assignments)
            completed = sum(
                1 for a in assignments
                if sub_lookup.get((student.id, a.id), {}).get("submitted", False)
            )
            row["modules_completed"] = completed
            row["modules_needed"] = total_assignments
            needed = total_assignments

        # 488 end-of-term rule: past week 8, all work must be in
        if course.course_type == "488" and term_progress is not None and term_progress >= 0.8:
            if completed >= needed:
                row["status"] = "on-track"
            else:
                row["status"] = "failing"
        elif term_progress is not None:
            expected_now = term_progress * needed
            if completed >= expected_now:
                row["status"] = "on-track"
            elif completed >= expected_now - 1:
                row["status"] = "behind"
            else:
                row["status"] = "failing"
        else:
            # No term progress available — end-of-term threshold
            if completed >= needed:
                row["status"] = "on-track"
            elif completed >= needed - 2:
                row["status"] = "behind"
            else:
                row["status"] = "failing"

        students.append(row)

    return {
        "course_id": course_id,
        "course_type": course.course_type,
        "assignments": assignment_cols,
        "modules": modules,
        "students": students,
    }


@router.get("/courses/{course_id}/assignments-with-submissions")
def list_assignments_with_submissions(course_id: int, db: Session = Depends(get_db)):
    """Get all assignments for a course grouped by module, each with submission count."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    # Query assignments with submission counts via outer join
    results = (
        db.query(Assignment, sa_func.count(Submission.id).label("submission_count"))
        .outerjoin(Submission, Submission.assignment_id == Assignment.id)
        .filter(Assignment.course_id == course_id)
        .group_by(Assignment.id)
        .order_by(Assignment.module_number, Assignment.position)
        .all()
    )

    # Group by module_number
    modules = {}
    for assignment, sub_count in results:
        mod = assignment.module_number or 0
        if mod not in modules:
            modules[mod] = []
        modules[mod].append({
            "id": assignment.id,
            "canvas_assignment_id": assignment.canvas_assignment_id,
            "name": assignment.name,
            "assignment_type": assignment.assignment_type,
            "module_number": assignment.module_number,
            "points_possible": assignment.points_possible,
            "due_at": str(assignment.due_at) if assignment.due_at else None,
            "submission_count": sub_count,
            "rubric_criteria": assignment.rubric_criteria,
        })

    # Return as sorted list of module groups
    return [
        {"module_number": mod_num, "assignments": assignments}
        for mod_num, assignments in sorted(modules.items())
    ]


@router.get("/assignments/{assignment_id}/submissions")
def list_assignment_submissions(assignment_id: int, db: Session = Depends(get_db)):
    """Get all submissions for an assignment with student info."""
    assignment = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    if not assignment:
        raise HTTPException(status_code=404, detail="Assignment not found")

    submissions = (
        db.query(Submission)
        .filter(Submission.assignment_id == assignment_id)
        .options(joinedload(Submission.student))
        .all()
    )

    # Subquery: latest ai_evaluation per submission (highest id)
    latest_eval_subq = (
        db.query(
            AIEvaluation.submission_id,
            sa_func.max(AIEvaluation.id).label("max_eval_id"),
        )
        .group_by(AIEvaluation.submission_id)
        .subquery()
    )

    submission_ids = [s.id for s in submissions]
    eval_lookup = {}
    if submission_ids:
        latest_evals = (
            db.query(AIEvaluation)
            .join(
                latest_eval_subq,
                (AIEvaluation.id == latest_eval_subq.c.max_eval_id),
            )
            .filter(AIEvaluation.submission_id.in_(submission_ids))
            .all()
        )
        for ev in latest_evals:
            eval_lookup[ev.submission_id] = ev

    result_submissions = []
    for s in submissions:
        ev = eval_lookup.get(s.id)
        if ev is None:
            evaluation_status = "none"
            evaluation_id = None
            ai_score = None
            human_approved = False
        else:
            evaluation_id = ev.id
            ai_score = ev.ai_score
            human_approved = ev.human_approved or False
            if human_approved:
                evaluation_status = "approved"
            else:
                evaluation_status = "evaluated"

        result_submissions.append({
            "id": s.id,
            "student_id": s.student_id,
            "student_name": s.student.name if s.student else "Unknown",
            "student_email": s.student.email if s.student else None,
            "workflow_state": s.workflow_state,
            "score": s.score,
            "submitted_at": str(s.submitted_at) if s.submitted_at else None,
            "late": s.late,
            "missing": s.missing,
            "excused": s.excused,
            "evaluation_status": evaluation_status,
            "evaluation_id": evaluation_id,
            "ai_score": ai_score,
            "human_approved": human_approved,
        })

    return {
        "assignment_id": assignment_id,
        "assignment_name": assignment.name,
        "points_possible": assignment.points_possible,
        "rubric_criteria": assignment.rubric_criteria,
        "submissions": result_submissions,
    }


class RubricUpdate(BaseModel):
    rubric_criteria: Optional[str] = None


@router.put("/assignments/{assignment_id}/rubric")
def update_rubric(assignment_id: int, update: RubricUpdate, db: Session = Depends(get_db)):
    """Save rubric criteria for an assignment."""
    assignment = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    if not assignment:
        raise HTTPException(status_code=404, detail="Assignment not found")

    assignment.rubric_criteria = update.rubric_criteria
    db.commit()
    return {"id": assignment.id, "rubric_criteria": assignment.rubric_criteria}
