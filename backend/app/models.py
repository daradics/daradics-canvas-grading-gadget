from sqlalchemy import Column, Integer, String, Float, Boolean, Text, Date, DateTime, ForeignKey, func
from sqlalchemy.orm import relationship
from app.database import Base


class Term(Base):
    __tablename__ = "terms"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    canvas_term_id = Column(Integer, unique=True, nullable=True)
    start_date = Column(Date, nullable=True)
    end_date = Column(Date, nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, server_default=func.now())

    courses = relationship("Course", back_populates="term")


class Course(Base):
    __tablename__ = "courses"

    id = Column(Integer, primary_key=True, index=True)
    canvas_course_id = Column(Integer, unique=True, nullable=False)
    name = Column(String, nullable=False)
    course_code = Column(String, nullable=True)
    course_type = Column(String, nullable=True)  # '188' or '488'
    credit_options = Column(String, nullable=True)  # JSON string of available credit options
    term_id = Column(Integer, ForeignKey("terms.id"), nullable=True)
    is_active = Column(Boolean, default=True)
    last_synced_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    term = relationship("Term", back_populates="courses")
    enrollments = relationship("Enrollment", back_populates="course")
    assignment_groups = relationship("AssignmentGroup", back_populates="course")
    assignments = relationship("Assignment", back_populates="course")


class Student(Base):
    __tablename__ = "students"

    id = Column(Integer, primary_key=True, index=True)
    canvas_user_id = Column(Integer, unique=True, nullable=False)
    name = Column(String, nullable=False)
    sortable_name = Column(String, nullable=True)
    email = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    enrollments = relationship("Enrollment", back_populates="student")


class Enrollment(Base):
    __tablename__ = "enrollments"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False)
    course_id = Column(Integer, ForeignKey("courses.id"), nullable=False)
    canvas_enrollment_id = Column(Integer, unique=True, nullable=True)
    role = Column(String, default="student")
    enrollment_status = Column(String, default="active")
    credit_hours = Column(Integer, nullable=True)
    student_group = Column(String, nullable=True)
    metadata_json = Column(Text, nullable=True)
    current_score = Column(Float, nullable=True)
    current_grade = Column(String, nullable=True)
    final_score = Column(Float, nullable=True)
    final_grade = Column(String, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    student = relationship("Student", back_populates="enrollments")
    course = relationship("Course", back_populates="enrollments")


class AssignmentGroup(Base):
    __tablename__ = "assignment_groups"

    id = Column(Integer, primary_key=True, index=True)
    canvas_group_id = Column(Integer, unique=True, nullable=False)
    course_id = Column(Integer, ForeignKey("courses.id"), nullable=False)
    name = Column(String, nullable=False)
    group_weight = Column(Float, default=0.0)
    position = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    course = relationship("Course", back_populates="assignment_groups")
    assignments = relationship("Assignment", back_populates="assignment_group")


class Assignment(Base):
    __tablename__ = "assignments"

    id = Column(Integer, primary_key=True, index=True)
    canvas_assignment_id = Column(Integer, unique=True, nullable=False)
    course_id = Column(Integer, ForeignKey("courses.id"), nullable=False)
    assignment_group_id = Column(Integer, ForeignKey("assignment_groups.id"), nullable=True)
    name = Column(String, nullable=False)
    assignment_type = Column(String, nullable=True)  # reading, writing, discussion, report
    module_number = Column(Integer, nullable=True)
    description = Column(Text, nullable=True)
    points_possible = Column(Float, default=0.0)
    due_at = Column(DateTime, nullable=True)
    submission_types = Column(String, nullable=True)
    discussion_topic_id = Column(Integer, nullable=True)
    grading_type = Column(String, default="points")
    published = Column(Boolean, default=True)
    position = Column(Integer, nullable=True)
    rubric_criteria = Column(Text, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    course = relationship("Course", back_populates="assignments")
    assignment_group = relationship("AssignmentGroup", back_populates="assignments")
    submissions = relationship("Submission", back_populates="assignment")


class Submission(Base):
    __tablename__ = "submissions"

    id = Column(Integer, primary_key=True, index=True)
    canvas_submission_id = Column(Integer, unique=True, nullable=True)
    assignment_id = Column(Integer, ForeignKey("assignments.id"), nullable=False)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False)
    score = Column(Float, nullable=True)
    grade = Column(String, nullable=True)
    submitted_at = Column(DateTime, nullable=True)
    graded_at = Column(DateTime, nullable=True)
    workflow_state = Column(String, default="unsubmitted")
    submission_type = Column(String, nullable=True)
    body = Column(Text, nullable=True)
    attachments_json = Column(Text, nullable=True)  # JSON array of {filename, url, content_type, size, preview_url}
    late = Column(Boolean, default=False)
    missing = Column(Boolean, default=False)
    excused = Column(Boolean, default=False)
    synced_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())

    assignment = relationship("Assignment", back_populates="submissions")
    student = relationship("Student")
    ai_evaluations = relationship("AIEvaluation", back_populates="submission")


class MessageTemplate(Base):
    __tablename__ = "message_templates"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    subject = Column(String, nullable=False)
    body_template = Column(Text, nullable=False)
    template_variables_json = Column(Text, nullable=True)
    course_type = Column(String, nullable=True)  # '188', '488', or null for general
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class MessageSent(Base):
    __tablename__ = "messages_sent"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=True)  # ephemeral FK, may be NULL after restart
    canvas_user_id = Column(Integer, nullable=True)  # persistent Canvas ID for cross-session lookups
    course_id = Column(Integer, ForeignKey("courses.id"), nullable=True)
    template_id = Column(Integer, ForeignKey("message_templates.id"), nullable=True)
    subject = Column(String, nullable=True)  # metadata only; full content lives in Canvas
    body = Column(Text, nullable=True)  # cleared on restart; Canvas conversation is system of record
    channel = Column(String, default="canvas_dm")  # canvas_dm or email
    status = Column(String, default="sent")  # sent or failed
    canvas_conversation_id = Column(Integer, nullable=True)
    sent_at = Column(DateTime, server_default=func.now())

    student = relationship("Student", foreign_keys=[student_id])
    course = relationship("Course")
    template = relationship("MessageTemplate")


class AIEvaluation(Base):
    __tablename__ = "ai_evaluations"

    id = Column(Integer, primary_key=True, index=True)
    submission_id = Column(Integer, ForeignKey("submissions.id"), nullable=False)
    anonymized_text = Column(Text, nullable=True)
    ai_response = Column(Text, nullable=True)
    ai_score = Column(Float, nullable=True)
    ai_comment_draft = Column(Text, nullable=True)
    ai_feedback = Column(Text, nullable=True)
    rubric_criteria = Column(Text, nullable=True)
    model_used = Column(String, nullable=True)
    tokens_used = Column(Integer, nullable=True)
    human_approved = Column(Boolean, default=False)
    human_edited_comment = Column(Text, nullable=True)
    final_comment = Column(Text, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    approved_at = Column(DateTime, nullable=True)

    submission = relationship("Submission", back_populates="ai_evaluations")


class PIIAuditLog(Base):
    __tablename__ = "pii_audit_log"

    id = Column(Integer, primary_key=True, autoincrement=True)
    submission_id = Column(Integer, ForeignKey("submissions.id"), nullable=False)
    original_hash = Column(String, nullable=False)  # SHA-256 of original text
    replacements_json = Column(Text, nullable=True)  # JSON list of replacements made
    anonymized_hash = Column(String, nullable=False)  # SHA-256 of anonymized text
    created_at = Column(DateTime, server_default=func.now())


class GradeSyncLog(Base):
    __tablename__ = "grade_sync_log"

    id = Column(Integer, primary_key=True, autoincrement=True)
    course_id = Column(Integer, ForeignKey("courses.id"), nullable=False)
    changes_json = Column(Text, nullable=True)  # JSON: list of {student_name, old_grade, new_grade}
    total_synced = Column(Integer, default=0)
    total_changed = Column(Integer, default=0)
    synced_at = Column(DateTime, server_default=func.now())

    course = relationship("Course")


class StudentSettings(Base):
    """Persistent local settings per student-course pair (survives session resets)."""
    __tablename__ = "student_settings"

    id = Column(Integer, primary_key=True, index=True)
    canvas_user_id = Column(Integer, nullable=False)
    canvas_course_id = Column(Integer, nullable=False)
    credit_hours = Column(Integer, nullable=True)
    student_group = Column(String, nullable=True)
    metadata_json = Column(Text, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class SpeedGraderGrade(Base):
    """Persistent local grades and comments for the SpeedGrader.
    Uses canvas IDs so data survives ephemeral session clears."""
    __tablename__ = "speedgrader_grades"

    id = Column(Integer, primary_key=True, index=True)
    canvas_course_id = Column(Integer, nullable=False)
    canvas_assignment_id = Column(Integer, nullable=False)
    canvas_user_id = Column(Integer, nullable=False)
    grade = Column(String, nullable=True)  # "P", "NP", or null
    comment = Column(Text, nullable=True)
    synced_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class MIVActivityLog(Base):
    """Log of all MIV AI assist calls — tracks prompts, responses, and context for template discovery."""
    __tablename__ = "miv_activity_log"

    id = Column(Integer, primary_key=True, index=True)
    canvas_course_id = Column(Integer, nullable=False)
    canvas_assignment_id = Column(Integer, nullable=False)
    assignment_name = Column(String, nullable=True)
    canvas_user_id = Column(Integer, nullable=True)
    prompt = Column(Text, nullable=False)
    selected_text = Column(Text, nullable=True)
    include_assignment = Column(Boolean, default=False)
    response = Column(Text, nullable=True)
    tokens_estimated = Column(Integer, nullable=True)
    created_at = Column(DateTime, server_default=func.now())


class GradeReport(Base):
    __tablename__ = "grade_reports"

    id = Column(Integer, primary_key=True, index=True)
    course_id = Column(Integer, ForeignKey("courses.id"), nullable=False)
    term_id = Column(Integer, ForeignKey("terms.id"), nullable=True)
    report_type = Column(String, nullable=False)
    file_path = Column(String, nullable=True)
    generated_at = Column(DateTime, server_default=func.now())

    course = relationship("Course")
    term = relationship("Term")
