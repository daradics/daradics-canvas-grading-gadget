import logging
from datetime import datetime, timedelta
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload
from typing import Optional

from app.database import get_db
from app.models import (
    Course, Enrollment, Assignment, Submission, Student,
    Term, MessageSent, StudentSettings,
)
from app.routes.grading import compute_module_completion, compute_grade_188, compute_grade_488

router = APIRouter()
logger = logging.getLogger(__name__)


# ============================================================
# Semantic root categorization for Word Tree
# ============================================================

_STOP_WORDS = {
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
    'really','think','things','thing','something','anything','everything','nothing',
    'want','know','feel','felt','told','said','going','went','came','able','back',
    'would','could','should','being','doing','having','getting','making','taking',
    'first','time','people','person','part','place','year','years','used','using',
    'able','still','another','didn','doesn','wasn','aren','weren','hadn','hasn',
    'don','won','couldn','wouldn','shouldn','been','what','when','them','than',
    'over','such','more','most','some','other','very','just','also','only','work',
    'different','important','through','never','always','often',
    'around','thought','started','became','called','asked','looked','seemed',
}

# Each category: (display_label, frozenset of seed words)
# Words are lowercase stems/forms — we match any word that starts with a seed
# to catch inflections (e.g. "frustrat" matches frustrated, frustrating, frustration)
_SEMANTIC_CATEGORIES = [
    ("Emotions & Affect", {
        # Core emotions
        'happy','happiness','sad','sadness','anger','angry','fear','afraid','scared',
        'anxious','anxiety','nervous','worry','worried','stress','stressed',
        'excit','joy','joyful','delight','pleased','content','satisf',
        'frustrat','disappoint','upset','confus','overwhelm','shock',
        'comfort','uncomfortable','discomfort','uneasy','tense','tension',
        'lonely','loneli','homesick','nostalgic','nostalgia',
        'grateful','thankful','appreciat','proud','pride','confident','confidence',
        'embarrass','ashamed','shame','guilt','guilty',
        'curious','curios','surpris','amaz','wonder',
        'hope','hopeful','optimis','pessimis','discourag',
        'exhaust','tire','bored','boring','boredom',
        'inspir','motivat','empower','enthusias',
        'jealous','envy','resent','bitter',
        'relief','reliev','calm','peace','peaceful','serene',
        'vulner','insecur','helpless','powerless',
        'passion','compassion','empathy','sympathe','empath',
    }),
    ("Identity & Culture", {
        'culture','cultural','intercultural','cross-cultural','multicultural',
        'identity','identities','ethnic','ethnicity','racial','race','racism',
        'heritage','tradition','traditional','customs','ritual','ceremon',
        'values','beliefs','norms','taboo','sacred','secular',
        'belong','belonging','outsider','insider','other','othering','otherness',
        'diversity','diverse','inclusion','inclusive','exclusion','marginali',
        'privilege','oppression','discrimination','prejudice','stereotyp','bias',
        'gender','sexuality','masculin','feminin','queer','lgbtq',
        'religion','religious','spiritual','faith','muslim','christian','jewish',
        'buddhist','hindu','atheist','agnostic',
        'immigrant','migration','diaspora','refugee','exile','displacement',
        'indigenous','native','colonial','postcolonial','decoloni',
        'nation','national','nationalism','patriot','citizen','citizenship',
        'assimilat','accultur','integrat',
        'western','eastern','global','globali',
    }),
    ("Relationships & Social", {
        'family','parent','mother','father','sibling','brother','sister',
        'grandparent','grandmother','grandfather','uncle','aunt','cousin',
        'friend','friendship','roommate','classmate','peer','colleague',
        'professor','teacher','instructor','mentor','advisor','tutor',
        'partner','spouse','husband','wife','relationship','dating',
        'neighbor','stranger','acquaintance','companion',
        'host','homestay','landlord','housemate',
        'community','communities','group','team','cohort','network',
        'support','encourage','trust','loyal','betray',
        'conflict','argument','disagree','tension','reconcil',
        'collaborate','cooperat','connect','disconnect','bond','bonding',
    }),
    ("Communication & Language", {
        'language','linguistic','bilingual','multilingual','monolingual',
        'translat','interpret','misunderstand','miscommuni','misconcep',
        'conversation','discuss','dialogue','debate','negotiat',
        'accent','pronunciation','fluency','fluent','vocabulary','grammar',
        'nonverbal','gesture','facial','expression','tone','silence',
        'listen','speak','speaking','voice','articulate',
        'barrier','communicat','express','convey','clarif',
        'slang','idiom','colloquial','formal','informal',
        'writing','written','reading','literacy','rhetoric',
        'feedback','criticism','compliment','polite','rude','direct','indirect',
    }),
    ("Adaptation & Growth", {
        'adapt','adaptation','adjust','adjustment',
        'challenge','challenges','challenging','difficult','difficulty','struggle',
        'overcome','resilience','resilient','persever','persist',
        'growth','develop','development','progress','improve','improvement',
        'transform','transformation','evolve','evolution','change','changing',
        'learn','learning','lesson','discover','discovery','realiz','revelation',
        'reflect','reflection','introspect','awareness','self-aware',
        'comfort zone','discomfort','stretch','push','expand','broaden',
        'culture shock','reverse','reentry','transition','navigate',
        'coping','strateg','mechanism','approach','technique',
        'independence','independent','self-reliant','autonomous','maturity',
        'perspective','viewpoint','mindset','worldview','paradigm','lens',
        'open-minded','flexible','rigid','toleran','patient','patience',
        'accept','acceptance','embrace','resist','resistance',
    }),
    ("Places & Spaces", {
        'campus','university','college','school','classroom','library',
        'dormitory','apartment','residence','housing','accommodation',
        'restaurant','cafe','market','store','shop','mall','supermarket',
        'airport','station','terminal','bus','train','subway','metro',
        'church','temple','mosque','synagogue','shrine','cathedral',
        'museum','gallery','theater','cinema','stadium','park','garden',
        'hospital','clinic','pharmacy','office','workplace',
        'city','village','town','rural','urban','suburb','downtown',
        'neighborhood','district','province','region','border','abroad',
        'country','countries','homeland','overseas','foreign','domestic',
    }),
    ("Platforms & Technology", {
        'internet','wifi','online','offline','digital','virtual',
        'social media','website','blog','podcast','streaming','download',
        'email','texting','messaging','video call','notification',
        'application','platform','software','algorithm',
        'privacy','password','account','profile',
        'censorship','firewall','filter',
        'iphone','android','laptop','computer','tablet','smartphone',
    }),
    ("Academic & Intellectual", {
        'research','study','studying','assignment','homework','essay',
        'presentation','project','thesis','dissertation','paper',
        'lecture','seminar','workshop','conference','symposium',
        'curriculum','syllabus','course','program','degree','major','minor',
        'scholarship','fellowship','grant','funding','tuition',
        'grade','grading','exam','examination','test','quiz','assessment',
        'theory','concept','framework','methodology','analysis','argument',
        'knowledge','understanding','comprehension','critical','thinking',
        'academic','scholar','intellectual','pedagogy','education',
        'reading','literature','source','citation','reference',
        'interdisciplinary','transdisciplinary','comparative',
    }),
    ("Daily Life & Practices", {
        'food','cooking','cuisine','recipe','meal','breakfast','lunch','dinner',
        'restaurant','eating','diet','vegetarian','vegan','halal','kosher',
        'grocery','ingredient','spice','flavor','taste','delicious',
        'coffee','tea','alcohol','drinking','beverage',
        'transportation','driving','commute','bicycle','walking',
        'weather','climate','season','temperature','rain','snow','humidity',
        'health','exercise','fitness','sport','yoga','meditation',
        'sleep','routine','schedule','habit','lifestyle',
        'money','budget','expense','cost','price','currency','exchange',
        'clothing','fashion','dress','uniform','modesty',
        'hygiene','cleanliness','bathroom','laundry',
        'holiday','celebration','festival','vacation','travel','tourism',
        'music','dance','art','craft','performance','entertainment',
    }),
    ("Power & Systems", {
        'power','authority','hierarchy','status','class','inequality',
        'justice','injustice','equity','equality','fairness',
        'democracy','government','politics','political','policy','law','legal',
        'rights','freedom','liberty','autonomy','sovereignty',
        'capitalism','socialism','economy','economic','poverty','wealth',
        'institution','bureaucracy','systemic','structural','reform',
        'activism','protest','movement','revolution','resistance','advocate',
        'media','propaganda','censorship','journalism','narrative',
        'labor','worker','employment','exploitation','wage',
        'healthcare','welfare','safety','security','surveillance',
        'education system','meritocracy','access','opportunity',
        'colonialism','imperialism','neoliberal','hegemony',
    }),
]

# Brands, apps, and services — matched with min length 2 (exact match only)
_BRANDS_AND_SERVICES = {
    # Social media
    'instagram','facebook','twitter','tiktok','snapchat','whatsapp',
    'youtube','netflix','spotify','pinterest','reddit','linkedin',
    'wechat','kakaotalk','telegram','signal','discord','slack',
    'threads','tumblr','twitch','vimeo','flickr',
    # Tech companies
    'google','apple','amazon','microsoft','meta','openai',
    'samsung','sony','nintendo','tesla','spacex',
    # Communication
    'zoom','skype','facetime','teams','webex','hangouts',
    # Services
    'uber','lyft','airbnb','booking','expedia','doordash','grubhub',
    'venmo','paypal','cashapp','zelle',
    # Learning & productivity
    'duolingo','grammarly','chatgpt','canvas','quizlet','kahoot',
    'notion','evernote','trello',
    # Streaming & media
    'hulu','disney','hbomax','peacock','crunchyroll','pandora',
    'tidal','soundcloud','audible',
    # Other
    'starbucks','mcdonalds','walmart','target','costco','ikea',
    'nike','adidas','zara','uniqlo',
    'gopro','fitbit','alexa','siri',
}

def _categorize_roots(sentences):
    """Categorize frequent corpus words into semantic groups.

    Returns dict: { category_label: [words], ..., "_flat": [all_words] }
    Only categories with ≥1 matching word are included.
    """
    import re
    from collections import Counter

    word_counts = Counter()
    for s in sentences:
        for w in re.sub(r'[^a-z\s]', '', s["text"].lower()).split():
            if w not in _STOP_WORDS and len(w) > 2:
                word_counts[w] += 1

    min_freq = max(2, len(sentences) // 50)
    # Get a broader pool of frequent words to categorize
    frequent = {w for w, c in word_counts.items() if c >= min_freq}

    # Match words to categories using prefix matching
    categorized = {}
    claimed = set()
    for label, seeds in _SEMANTIC_CATEGORIES:
        matches = []
        for word in frequent:
            if word in claimed or len(word) < 4:
                continue
            for seed in seeds:
                # word starts with seed (catches inflections: frustrat → frustrated)
                # but NOT seed starts with word (avoids: help → helpless, intern → internet)
                if word == seed or (len(seed) >= 4 and word.startswith(seed)):
                    matches.append(word)
                    claimed.add(word)
                    break
        if matches:
            # Sort by frequency descending, limit per category
            matches.sort(key=lambda w: -word_counts[w])
            categorized[label] = matches[:8]

    # Brands & Services — exact match, any length ≥ 3
    brand_matches = []
    for word in frequent:
        if word in _BRANDS_AND_SERVICES and word not in claimed and len(word) >= 3:
            brand_matches.append(word)
            claimed.add(word)
    if brand_matches:
        brand_matches.sort(key=lambda w: -word_counts[w])
        categorized["Brands & Services"] = brand_matches[:10]

    # Corpus-specific: frequent words that don't match any category
    # These are the most interesting — unique to this particular corpus
    unclaimed = [w for w in frequent if w not in claimed and len(w) > 4]
    unclaimed.sort(key=lambda w: -word_counts[w])
    if unclaimed:
        categorized["Corpus Highlights"] = unclaimed[:10]

    # Flat list for backward compat (top across all categories)
    flat = []
    for words in categorized.values():
        flat.extend(words)
    flat.sort(key=lambda w: -word_counts[w])
    categorized["_flat"] = flat[:20]

    return categorized


@router.get("/analytics/pace-distribution")
def pace_distribution(
    course_id: Optional[int] = Query(None),
    term_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
):
    """Pace distribution across one or all courses.

    Returns per-course breakdown of on-track / behind / failing counts,
    plus an aggregate across all requested courses.
    """
    query = db.query(Course)
    if course_id:
        query = query.filter(Course.id == course_id)
    elif term_id:
        query = query.filter(Course.term_id == term_id)

    courses = query.all()
    if not courses:
        return {"courses": [], "aggregate": {"on_track": 0, "behind": 0, "failing": 0, "total": 0}}

    results = []
    agg = {"on_track": 0, "behind": 0, "failing": 0, "total": 0}

    for course in courses:
        enrollments = (
            db.query(Enrollment)
            .filter(Enrollment.course_id == course.id)
            .options(joinedload(Enrollment.student))
            .all()
        )

        stats = {"on_track": 0, "behind": 0, "failing": 0, "total": 0}

        for e in enrollments:
            status = _compute_status(e, course, db)
            stats["total"] += 1
            if status == "on-track":
                stats["on_track"] += 1
            elif status == "behind":
                stats["behind"] += 1
            else:
                stats["failing"] += 1

        if stats["total"] == 0:
            continue

        results.append({
            "course_id": course.id,
            "course_code": course.course_code,
            "course_name": course.name,
            "course_type": course.course_type,
            **stats,
        })

        for k in ("on_track", "behind", "failing", "total"):
            agg[k] += stats[k]

    return {"courses": results, "aggregate": agg}


@router.get("/analytics/module-heatmap/{course_id}")
def module_heatmap(course_id: int, db: Session = Depends(get_db)):
    """Per-module completion rates for a 188 course.

    Returns each module with: total students, completed count, completion rate,
    and per-assignment completion within that module.
    """
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    assignments = (
        db.query(Assignment)
        .filter(Assignment.course_id == course_id, Assignment.module_number.isnot(None))
        .order_by(Assignment.module_number, Assignment.position)
        .all()
    )

    enrollments = db.query(Enrollment).filter(Enrollment.course_id == course_id).all()
    student_ids = [e.student_id for e in enrollments]
    total_students = len(student_ids)

    if not assignments or total_students == 0:
        return {"course_id": course_id, "modules": [], "total_students": 0}

    # Fetch all submissions at once
    assignment_ids = [a.id for a in assignments]
    submissions = (
        db.query(Submission)
        .filter(
            Submission.assignment_id.in_(assignment_ids),
            Submission.student_id.in_(student_ids),
        )
        .all()
    )

    sub_lookup = set()
    for s in submissions:
        if s.workflow_state not in ("unsubmitted", None) or s.submitted_at is not None:
            sub_lookup.add((s.student_id, s.assignment_id))

    # Group assignments by module
    modules_map = defaultdict(list)
    for a in assignments:
        modules_map[a.module_number].append(a)

    modules = []
    for mod_num in sorted(modules_map.keys()):
        mod_assignments = modules_map[mod_num]

        # Per-assignment completion
        assignment_stats = []
        for a in mod_assignments:
            completed = sum(1 for sid in student_ids if (sid, a.id) in sub_lookup)
            assignment_stats.append({
                "assignment_id": a.id,
                "name": a.name,
                "assignment_type": a.assignment_type,
                "completed": completed,
                "rate": round(completed / total_students * 100, 1) if total_students else 0,
            })

        # Module-level: complete = all assignments in module submitted
        module_complete = sum(
            1 for sid in student_ids
            if all((sid, a.id) in sub_lookup for a in mod_assignments)
        )

        modules.append({
            "module_number": mod_num,
            "completed": module_complete,
            "total_students": total_students,
            "rate": round(module_complete / total_students * 100, 1) if total_students else 0,
            "assignments": assignment_stats,
        })

    return {"course_id": course_id, "course_type": course.course_type, "modules": modules, "total_students": total_students}


@router.get("/analytics/submission-velocity/{course_id}")
def submission_velocity(course_id: int, db: Session = Depends(get_db)):
    """Weekly submission counts over the term timeline.

    Groups all submissions by the week they were submitted, returning
    a time series suitable for a bar/line chart.
    """
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    assignment_ids = [
        a.id for a in db.query(Assignment).filter(Assignment.course_id == course_id).all()
    ]

    if not assignment_ids:
        return {"course_id": course_id, "weeks": []}

    submissions = (
        db.query(Submission)
        .filter(
            Submission.assignment_id.in_(assignment_ids),
            Submission.submitted_at.isnot(None),
        )
        .all()
    )

    # Determine term boundaries
    term = db.query(Term).filter(Term.id == course.term_id).first() if course.term_id else None
    if term and term.start_date:
        term_start = datetime.combine(term.start_date, datetime.min.time())
    elif submissions:
        term_start = min(s.submitted_at for s in submissions)
    else:
        return {"course_id": course_id, "weeks": []}

    if term and term.end_date:
        term_end = datetime.combine(term.end_date, datetime.min.time())
    else:
        term_end = datetime.utcnow()

    # Bucket by week
    weekly = defaultdict(int)
    for s in submissions:
        if s.submitted_at:
            week_num = max(0, (s.submitted_at - term_start).days // 7)
            weekly[week_num] += 1

    total_weeks = max(1, (term_end - term_start).days // 7 + 1)
    weeks = []
    for w in range(total_weeks):
        week_start = term_start + timedelta(weeks=w)
        weeks.append({
            "week": w + 1,
            "week_start": week_start.strftime("%Y-%m-%d"),
            "submissions": weekly.get(w, 0),
        })

    return {"course_id": course_id, "weeks": weeks, "total_submissions": len(submissions)}


@router.get("/analytics/message-effectiveness/{course_id}")
def message_effectiveness(course_id: int, db: Session = Depends(get_db)):
    """Cross-reference message sends with subsequent submission activity.

    For each student who received a message, counts submissions in the
    7 days before vs 7 days after the message was sent.
    """
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    messages = (
        db.query(MessageSent)
        .filter(MessageSent.course_id == course_id, MessageSent.status == "sent")
        .all()
    )

    if not messages:
        return {
            "course_id": course_id,
            "total_messages": 0,
            "students": [],
            "summary": {"avg_before": 0, "avg_after": 0, "responded_pct": 0},
        }

    assignment_ids = [
        a.id for a in db.query(Assignment).filter(Assignment.course_id == course_id).all()
    ]

    # Group messages by student (canvas_user_id for cross-session stability)
    student_messages = defaultdict(list)
    for m in messages:
        if m.canvas_user_id and m.sent_at:
            student_messages[m.canvas_user_id].append(m)

    # Resolve canvas_user_id -> student_id for submission lookup
    students_by_canvas = {}
    for s in db.query(Student).all():
        students_by_canvas[s.canvas_user_id] = s

    results = []
    total_before = 0
    total_after = 0
    responded_count = 0

    for canvas_uid, msgs in student_messages.items():
        student = students_by_canvas.get(canvas_uid)
        if not student:
            continue

        # Use earliest message as the intervention point
        msgs.sort(key=lambda m: m.sent_at)
        first_msg = msgs[0]
        msg_time = first_msg.sent_at

        # Count submissions 7 days before and after
        window = timedelta(days=7)
        subs_before = (
            db.query(Submission)
            .filter(
                Submission.student_id == student.id,
                Submission.assignment_id.in_(assignment_ids),
                Submission.submitted_at.isnot(None),
                Submission.submitted_at >= msg_time - window,
                Submission.submitted_at < msg_time,
            )
            .count()
        ) if assignment_ids else 0

        subs_after = (
            db.query(Submission)
            .filter(
                Submission.student_id == student.id,
                Submission.assignment_id.in_(assignment_ids),
                Submission.submitted_at.isnot(None),
                Submission.submitted_at >= msg_time,
                Submission.submitted_at <= msg_time + window,
            )
            .count()
        ) if assignment_ids else 0

        total_before += subs_before
        total_after += subs_after
        if subs_after > 0:
            responded_count += 1

        results.append({
            "canvas_user_id": canvas_uid,
            "student_name": student.name,
            "first_message_at": str(first_msg.sent_at),
            "message_count": len(msgs),
            "template_name": first_msg.subject or "Unknown",
            "subs_7d_before": subs_before,
            "subs_7d_after": subs_after,
            "delta": subs_after - subs_before,
        })

    student_count = len(results)
    return {
        "course_id": course_id,
        "total_messages": len(messages),
        "students": sorted(results, key=lambda r: r["delta"], reverse=True),
        "summary": {
            "students_messaged": student_count,
            "avg_before": round(total_before / student_count, 1) if student_count else 0,
            "avg_after": round(total_after / student_count, 1) if student_count else 0,
            "responded_pct": round(responded_count / student_count * 100) if student_count else 0,
        },
    }


@router.get("/analytics/term-comparison")
def term_comparison(
    course_code_pattern: Optional[str] = Query(None, description="e.g. 'DEPT 188'"),
    db: Session = Depends(get_db),
):
    """Compare the same course across terms.

    Groups courses by course_code pattern and computes pass rate,
    enrollment count, and pace distribution per term.
    """
    query = db.query(Course).filter(Course.term_id.isnot(None))
    courses = query.all()

    if not courses:
        return {"groups": []}

    # Group courses by normalized code
    groups = defaultdict(list)
    for c in courses:
        code = _normalize_code(c.course_code or c.name)
        if course_code_pattern and course_code_pattern.lower() not in code.lower():
            continue
        groups[code].append(c)

    results = []
    for code, group_courses in sorted(groups.items()):
        terms_data = []
        for course in sorted(group_courses, key=lambda c: c.term_id or 0):
            term = db.query(Term).filter(Term.id == course.term_id).first() if course.term_id else None

            enrollments = (
                db.query(Enrollment)
                .filter(Enrollment.course_id == course.id)
                .options(joinedload(Enrollment.student))
                .all()
            )

            total = len(enrollments)
            if total == 0:
                continue

            pass_count = 0
            status_counts = {"on_track": 0, "behind": 0, "failing": 0}

            for e in enrollments:
                # Grade
                if course.course_type == "188":
                    completed, all_mods = compute_module_completion(e.student_id, course.id, db)
                    grade_info = compute_grade_188(completed, all_mods, e.credit_hours)
                else:
                    grade_info = compute_grade_488(e.student_id, course.id, db)

                effective_grade = e.final_grade or grade_info["grade"]
                if effective_grade == "P":
                    pass_count += 1

                # Status
                status = _compute_status(e, course, db)
                if status == "on-track":
                    status_counts["on_track"] += 1
                elif status == "behind":
                    status_counts["behind"] += 1
                else:
                    status_counts["failing"] += 1

            terms_data.append({
                "course_id": course.id,
                "term_name": term.name if term else "Unknown",
                "term_id": course.term_id,
                "enrolled": total,
                "pass_count": pass_count,
                "pass_rate": round(pass_count / total * 100, 1) if total else 0,
                **status_counts,
            })

        if terms_data:
            results.append({"course_code": code, "terms": terms_data})

    return {"groups": results}


# --- Helpers ---

def _compute_status(enrollment, course, db):
    """Compute pace status for a single enrollment."""
    from datetime import date

    if course.course_type == "188":
        completed, all_mods = compute_module_completion(enrollment.student_id, course.id, db)
        modules_completed = len(completed)
        needed = 6 if enrollment.credit_hours in (1, 4) or enrollment.credit_hours is None else 3

        term = course.term
        today = date.today()
        if term and term.start_date and term.end_date and term.start_date < term.end_date:
            total_days = (term.end_date - term.start_date).days
            elapsed_days = max(0, min((today - term.start_date).days, total_days))
            progress = elapsed_days / total_days
            expected = progress * needed
            if modules_completed >= expected:
                return "on-track"
            elif modules_completed >= expected - 1:
                return "behind"
            else:
                return "failing"
        else:
            if modules_completed >= needed:
                return "on-track"
            elif modules_completed >= needed - 2:
                return "behind"
            else:
                return "failing"
    else:
        assignments = db.query(Assignment).filter(Assignment.course_id == course.id).all()
        for a in assignments:
            sub = db.query(Submission).filter(
                Submission.student_id == enrollment.student_id,
                Submission.assignment_id == a.id,
            ).first()
            if sub and (sub.workflow_state not in ("unsubmitted", None) or sub.submitted_at):
                return "on-track"
        return "failing"


@router.get("/analytics/submission-quality/{course_id}")
def submission_quality(course_id: int, db: Session = Depends(get_db)):
    """Aggregate Submission Pulse metrics across a course.

    Computes word count distribution, topic coverage, personal voice,
    and vocabulary richness for all submissions with body text.
    """
    import re
    import html as html_mod

    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    assignments = (
        db.query(Assignment)
        .filter(Assignment.course_id == course_id)
        .order_by(Assignment.module_number, Assignment.position)
        .all()
    )
    if not assignments:
        return {"course_id": course_id, "assignments": [], "summary": {}}

    assignment_ids = [a.id for a in assignments]
    enrollments = db.query(Enrollment).filter(Enrollment.course_id == course_id).options(joinedload(Enrollment.student)).all()
    student_ids = [e.student_id for e in enrollments]

    submissions = (
        db.query(Submission)
        .filter(
            Submission.assignment_id.in_(assignment_ids),
            Submission.student_id.in_(student_ids),
            Submission.body.isnot(None),
        )
        .all()
    ) if assignment_ids and student_ids else []

    STOP_WORDS = {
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
    }

    def strip_html(h):
        return re.sub(r'<[^>]*>', ' ', html_mod.unescape(h or ''))

    def analyze(body_html, instr_html):
        text = strip_html(body_html)
        words = re.sub(r"[^a-z0-9\s'-]", '', text.lower()).split()
        words = [w for w in words if w]
        wc = len(words)
        if wc < 5:
            return None

        # First person pronoun rate
        fp = sum(1 for w in words if w in ('i','me','my','mine','myself',"i'm","i've","i'd","i'll"))
        fp_rate = fp / wc if wc else 0

        # Vocabulary richness
        unique = set(re.sub(r'[^a-z]', '', w) for w in words if len(w) > 2)
        vocab = len(unique) / wc if wc else 0

        # Topic coverage from instructions
        if instr_html:
            instr_words = re.sub(r"[^a-z0-9\s]", '', strip_html(instr_html).lower()).split()
            key_words = [w for w in instr_words if w not in STOP_WORDS and len(w) > 4]
            key_set = set(key_words[:30])
            body_lower = text.lower()
            covered = sum(1 for kw in key_set if kw in body_lower) if key_set else 0
            coverage = covered / len(key_set) if key_set else 0
        else:
            coverage = None

        return {"word_count": wc, "first_person_rate": round(fp_rate, 4), "vocab_richness": round(vocab, 4), "coverage": round(coverage, 4) if coverage is not None else None}

    # Build assignment instruction lookup
    instr_lookup = {}
    for a in assignments:
        desc = None
        if hasattr(a, 'description') and a.description:
            desc = a.description
        instr_lookup[a.id] = desc

    # Analyze each submission
    assignment_results = {}
    all_wc = []
    all_fp = []
    all_vocab = []
    all_coverage = []
    student_metrics = defaultdict(list)

    for sub in submissions:
        result = analyze(sub.body, instr_lookup.get(sub.assignment_id))
        if not result:
            continue

        all_wc.append(result["word_count"])
        all_fp.append(result["first_person_rate"])
        all_vocab.append(result["vocab_richness"])
        if result["coverage"] is not None:
            all_coverage.append(result["coverage"])

        student_metrics[sub.student_id].append(result)

        aid = sub.assignment_id
        if aid not in assignment_results:
            a_obj = next((a for a in assignments if a.id == aid), None)
            assignment_results[aid] = {
                "assignment_id": aid,
                "name": a_obj.name if a_obj else "Unknown",
                "module_number": a_obj.module_number if a_obj else None,
                "word_counts": [],
                "fp_rates": [],
                "vocab_rates": [],
                "coverages": [],
            }
        assignment_results[aid]["word_counts"].append(result["word_count"])
        assignment_results[aid]["fp_rates"].append(result["first_person_rate"])
        assignment_results[aid]["vocab_rates"].append(result["vocab_richness"])
        if result["coverage"] is not None:
            assignment_results[aid]["coverages"].append(result["coverage"])

    # Build per-assignment summaries
    def summarize_list(vals):
        if not vals:
            return {"min": 0, "max": 0, "avg": 0, "median": 0, "count": 0}
        s = sorted(vals)
        return {
            "min": round(s[0], 2),
            "max": round(s[-1], 2),
            "avg": round(sum(s) / len(s), 2),
            "median": round(s[len(s) // 2], 2),
            "count": len(s),
        }

    per_assignment = []
    for aid in [a.id for a in assignments]:
        if aid not in assignment_results:
            continue
        ar = assignment_results[aid]
        per_assignment.append({
            "assignment_id": ar["assignment_id"],
            "name": ar["name"],
            "module_number": ar["module_number"],
            "submissions_analyzed": len(ar["word_counts"]),
            "word_count": summarize_list(ar["word_counts"]),
            "first_person_rate": summarize_list(ar["fp_rates"]),
            "vocab_richness": summarize_list(ar["vocab_rates"]),
            "topic_coverage": summarize_list(ar["coverages"]),
        })

    # Per-student averages
    students_summary = []
    student_map = {e.student_id: e.student for e in enrollments}
    for sid, metrics in student_metrics.items():
        student = student_map.get(sid)
        avg_wc = round(sum(m["word_count"] for m in metrics) / len(metrics))
        avg_fp = round(sum(m["first_person_rate"] for m in metrics) / len(metrics), 4)
        avg_vocab = round(sum(m["vocab_richness"] for m in metrics) / len(metrics), 4)
        covs = [m["coverage"] for m in metrics if m["coverage"] is not None]
        avg_cov = round(sum(covs) / len(covs), 4) if covs else None
        students_summary.append({
            "student_id": sid,
            "name": student.name if student else "Unknown",
            "submissions_analyzed": len(metrics),
            "avg_word_count": avg_wc,
            "avg_first_person": avg_fp,
            "avg_vocab_richness": avg_vocab,
            "avg_coverage": avg_cov,
        })

    # Word count buckets for histogram
    buckets = {"<100": 0, "100-249": 0, "250-499": 0, "500-749": 0, "750+": 0}
    for wc in all_wc:
        if wc < 100: buckets["<100"] += 1
        elif wc < 250: buckets["100-249"] += 1
        elif wc < 500: buckets["250-499"] += 1
        elif wc < 750: buckets["500-749"] += 1
        else: buckets["750+"] += 1

    return {
        "course_id": course_id,
        "total_analyzed": len(all_wc),
        "total_enrolled": len(enrollments),
        "assignments": per_assignment,
        "students": sorted(students_summary, key=lambda s: s["avg_word_count"]),
        "summary": {
            "word_count": summarize_list(all_wc),
            "first_person_rate": summarize_list(all_fp),
            "vocab_richness": summarize_list(all_vocab),
            "topic_coverage": summarize_list(all_coverage),
            "word_count_buckets": buckets,
        },
    }


@router.get("/analytics/word-tree/{course_id}")
def word_tree_corpus(
    course_id: int,
    assignment_id: Optional[int] = Query(None),
    student_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
):
    """Return submission text corpus for Word Tree visualization.

    Returns sentences from submission bodies, optionally filtered by
    assignment and/or student. Each sentence tagged with its source.
    """
    import re
    import html as html_mod

    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    # Always build filter options from the FULL (unfiltered) set
    all_subs = db.query(Submission).join(Assignment).filter(
        Assignment.course_id == course_id,
        Submission.body.isnot(None),
    ).all()

    all_a_ids = set()
    all_s_ids = set()
    for sub in all_subs:
        all_a_ids.add(sub.assignment_id)
        all_s_ids.add(sub.student_id)

    assignment_map = {a.id: a for a in db.query(Assignment).filter(Assignment.id.in_(all_a_ids)).all()} if all_a_ids else {}
    student_map = {s.id: s for s in db.query(Student).filter(Student.id.in_(all_s_ids)).all()} if all_s_ids else {}

    # Apply filters for the actual sentence corpus
    if assignment_id or student_id:
        submissions = [s for s in all_subs
                       if (not assignment_id or s.assignment_id == assignment_id)
                       and (not student_id or s.student_id == student_id)]
    else:
        submissions = all_subs

    def strip_html(h):
        text = re.sub(r'<[^>]*>', ' ', html_mod.unescape(h or ''))
        return re.sub(r'\s+', ' ', text).strip()

    # Extract sentences from all submissions
    sentences = []
    for sub in submissions:
        text = strip_html(sub.body)
        if len(text) < 10:
            continue
        # Split on sentence boundaries
        sents = re.split(r'(?<=[.!?])\s+', text)
        a = assignment_map.get(sub.assignment_id)
        s = student_map.get(sub.student_id)
        for sent in sents:
            sent = sent.strip()
            if len(sent) > 10:
                sentences.append({
                    "text": sent,
                    "student_id": sub.student_id,
                    "student_name": s.name if s else "Unknown",
                    "assignment_id": sub.assignment_id,
                    "assignment_name": a.name if a else "Unknown",
                    "module_number": a.module_number if a else None,
                })

    # Build filter options
    assignment_options = [
        {"id": a.id, "name": a.name, "module_number": a.module_number}
        for a in sorted(assignment_map.values(), key=lambda a: (a.module_number or 0, a.position or 0))
    ]
    student_options = [
        {"id": s.id, "name": s.name}
        for s in sorted(student_map.values(), key=lambda s: s.sortable_name or s.name)
    ]

    categorized = _categorize_roots(sentences)

    return {
        "course_id": course_id,
        "total_sentences": len(sentences),
        "sentences": sentences,
        "suggested_roots": categorized.get("_flat", []),
        "root_categories": categorized,
        "filters": {
            "assignments": assignment_options,
            "students": student_options,
        },
    }


@router.get("/analytics/word-tree")
def word_tree_corpus_multi(
    course_ids: str = Query(..., description="Comma-separated course IDs"),
    assignment_id: Optional[int] = Query(None),
    student_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
):
    """Word Tree corpus across multiple courses (sections grouped by course_code)."""
    import re
    import html as html_mod
    from collections import Counter

    ids = [int(x) for x in course_ids.split(",") if x.strip().isdigit()]
    if not ids:
        raise HTTPException(status_code=400, detail="No valid course IDs")

    # Always build filter options from the FULL (unfiltered) set
    all_subs = db.query(Submission).join(Assignment).filter(
        Assignment.course_id.in_(ids),
        Submission.body.isnot(None),
    ).all()

    all_a_ids = set()
    all_s_ids = set()
    for sub in all_subs:
        all_a_ids.add(sub.assignment_id)
        all_s_ids.add(sub.student_id)

    assignment_map = {a.id: a for a in db.query(Assignment).filter(Assignment.id.in_(all_a_ids)).all()} if all_a_ids else {}
    student_map = {s.id: s for s in db.query(Student).filter(Student.id.in_(all_s_ids)).all()} if all_s_ids else {}

    # Apply filters for the actual sentence corpus
    if assignment_id or student_id:
        submissions = [s for s in all_subs
                       if (not assignment_id or s.assignment_id == assignment_id)
                       and (not student_id or s.student_id == student_id)]
    else:
        submissions = all_subs

    def strip_html(h):
        text = re.sub(r'<[^>]*>', ' ', html_mod.unescape(h or ''))
        return re.sub(r'\s+', ' ', text).strip()

    sentences = []
    for sub in submissions:
        text = strip_html(sub.body)
        if len(text) < 10:
            continue
        sents = re.split(r'(?<=[.!?])\s+', text)
        a = assignment_map.get(sub.assignment_id)
        s = student_map.get(sub.student_id)
        for sent in sents:
            sent = sent.strip()
            if len(sent) > 10:
                sentences.append({
                    "text": sent,
                    "student_id": sub.student_id,
                    "student_name": s.name if s else "Unknown",
                    "assignment_id": sub.assignment_id,
                    "assignment_name": a.name if a else "Unknown",
                    "module_number": a.module_number if a else None,
                })

    # Deduplicate assignments across sections by name
    seen_anames = set()
    assignment_options = []
    for a in sorted(assignment_map.values(), key=lambda a: (a.module_number or 0, a.position or 0)):
        key = (a.name, a.module_number)
        if key not in seen_anames:
            seen_anames.add(key)
            assignment_options.append({"id": a.id, "name": a.name, "module_number": a.module_number})

    student_options = [
        {"id": s.id, "name": s.name}
        for s in sorted(student_map.values(), key=lambda s: s.sortable_name or s.name)
    ]

    categorized = _categorize_roots(sentences)

    return {
        "course_ids": ids,
        "total_sentences": len(sentences),
        "sentences": sentences,
        "suggested_roots": categorized.get("_flat", []),  # backward compat
        "root_categories": categorized,
        "filters": {
            "assignments": assignment_options,
            "students": student_options,
        },
    }


@router.get("/analytics/at-risk/{course_id}")
def at_risk_students(course_id: int, db: Session = Depends(get_db)):
    """Identify at-risk students by combining multiple signals.

    Signals: low module/assignment completion, low submission word counts,
    late submissions, missing submissions, low engagement velocity.
    Returns a ranked risk list.
    """
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id)
        .options(joinedload(Enrollment.student))
        .all()
    )
    if not enrollments:
        return {"course_id": course_id, "students": [], "summary": {}}

    assignments = (
        db.query(Assignment)
        .filter(Assignment.course_id == course_id)
        .order_by(Assignment.module_number, Assignment.position)
        .all()
    )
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

    # Build per-student submission data
    sub_by_student = defaultdict(list)
    for s in submissions:
        sub_by_student[s.student_id].append(s)

    total_assignments = len(assignments)
    results = []

    for e in enrollments:
        student = e.student
        subs = sub_by_student.get(e.student_id, [])
        submitted = [s for s in subs if s.workflow_state not in ("unsubmitted", None) or s.submitted_at is not None]
        submitted_count = len(submitted)
        late_count = sum(1 for s in submitted if s.late)
        missing_count = sum(1 for s in subs if s.missing)

        # Completion rate
        completion_rate = submitted_count / total_assignments if total_assignments else 0

        # Average word count from body text
        word_counts = []
        import re
        for s in submitted:
            if s.body:
                text = re.sub(r'<[^>]*>', ' ', s.body)
                wc = len(text.split())
                if wc >= 5:
                    word_counts.append(wc)
        avg_wc = round(sum(word_counts) / len(word_counts)) if word_counts else 0

        # Recent activity: submissions in last 14 days
        cutoff = datetime.utcnow() - timedelta(days=14)
        recent = sum(1 for s in submitted if s.submitted_at and s.submitted_at >= cutoff)

        # Pace status
        status = _compute_status(e, course, db)

        # Risk score (0-100, higher = more at risk)
        risk = 0
        if status == "failing":
            risk += 40
        elif status == "behind":
            risk += 20
        if completion_rate < 0.5:
            risk += 20
        elif completion_rate < 0.75:
            risk += 10
        if avg_wc > 0 and avg_wc < 150:
            risk += 15
        elif avg_wc > 0 and avg_wc < 250:
            risk += 5
        if recent == 0:
            risk += 15
        if late_count > 2:
            risk += 10
        elif late_count > 0:
            risk += 5

        risk = min(100, risk)

        results.append({
            "student_id": e.student_id,
            "name": student.name if student else "Unknown",
            "status": status,
            "completion_rate": round(completion_rate * 100, 1),
            "submitted": submitted_count,
            "total_assignments": total_assignments,
            "late_count": late_count,
            "missing_count": missing_count,
            "avg_word_count": avg_wc,
            "recent_submissions": recent,
            "risk_score": risk,
            "risk_factors": _risk_factors(status, completion_rate, avg_wc, recent, late_count),
        })

    # Sort by risk score descending
    results.sort(key=lambda r: r["risk_score"], reverse=True)

    high = sum(1 for r in results if r["risk_score"] >= 50)
    medium = sum(1 for r in results if 25 <= r["risk_score"] < 50)
    low = sum(1 for r in results if r["risk_score"] < 25)

    return {
        "course_id": course_id,
        "students": results,
        "summary": {
            "total": len(results),
            "high_risk": high,
            "medium_risk": medium,
            "low_risk": low,
        },
    }


def _risk_factors(status, completion_rate, avg_wc, recent, late_count):
    """Generate human-readable risk factor descriptions."""
    factors = []
    if status == "failing":
        factors.append("Failing pace")
    elif status == "behind":
        factors.append("Behind pace")
    if completion_rate < 0.5:
        factors.append("Less than half completed")
    if avg_wc > 0 and avg_wc < 150:
        factors.append("Very low word counts")
    elif avg_wc > 0 and avg_wc < 250:
        factors.append("Below average word counts")
    if recent == 0:
        factors.append("No recent submissions (14d)")
    if late_count > 2:
        factors.append(f"{late_count} late submissions")
    return factors


def _normalize_code(code):
    """Normalize course code for grouping (e.g. 'DEPT 188 (Spring 2026; 12345)...' -> 'DEPT 188')."""
    if not code:
        return "Unknown"
    # Take everything before first parenthesis
    base = code.split("(")[0].strip()
    # Remove section numbers
    parts = base.split()
    if len(parts) >= 2:
        return " ".join(parts[:2])
    return base
