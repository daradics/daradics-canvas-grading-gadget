"""Canvas LMS API client with pagination and rate limiting."""

import os
import asyncio
import logging
import re
from typing import Optional

import httpx

logger = logging.getLogger(__name__)

CANVAS_BASE_URL = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1")
RATE_LIMIT_DELAY = 0.4  # seconds between requests


def get_token() -> str:
    return os.getenv("CANVAS_API_TOKEN", "")


def headers() -> dict:
    return {"Authorization": f"Bearer {get_token()}"}


async def fetch_paginated(
    path: str,
    params: Optional[dict] = None,
    client: Optional[httpx.AsyncClient] = None,
) -> list:
    """Fetch all pages from a Canvas API endpoint using Link header pagination."""
    results = []
    url = f"{CANVAS_BASE_URL}{path}" if not path.startswith("http") else path
    own_client = client is None

    if own_client:
        client = httpx.AsyncClient(timeout=30.0)

    try:
        page = 1
        while url:
            logger.info("Canvas API: GET %s (page %d)", url.split("?")[0].split("/api/v1")[-1], page)
            response = await client.get(url, headers=headers(), params=params)
            response.raise_for_status()

            data = response.json()
            if isinstance(data, list):
                results.extend(data)
            else:
                results.append(data)

            # Parse Link header for next page
            url = None
            params = None  # params are embedded in the next URL
            link_header = response.headers.get("link", "")
            for part in link_header.split(","):
                if 'rel="next"' in part:
                    match = re.search(r'<([^>]+)>', part)
                    if match:
                        url = match.group(1)

            if url:
                await asyncio.sleep(RATE_LIMIT_DELAY)
                page += 1

    finally:
        if own_client:
            await client.aclose()

    logger.info("Canvas API: fetched %d total items", len(results))
    return results


async def fetch_course(canvas_course_id: int) -> dict:
    """Fetch a single course from Canvas."""
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(
            f"{CANVAS_BASE_URL}/courses/{canvas_course_id}",
            headers=headers(),
            params={"include[]": "term"},
        )
        resp.raise_for_status()
        return resp.json()


async def fetch_enrollments(canvas_course_id: int) -> list:
    """Fetch all enrollments for a course."""
    return await fetch_paginated(
        f"/courses/{canvas_course_id}/enrollments",
        params={"per_page": 50, "type[]": "StudentEnrollment"},
    )


async def fetch_assignment_groups(canvas_course_id: int) -> list:
    """Fetch assignment groups for a course."""
    return await fetch_paginated(
        f"/courses/{canvas_course_id}/assignment_groups",
        params={"per_page": 50},
    )


async def fetch_assignments(canvas_course_id: int) -> list:
    """Fetch all assignments for a course."""
    return await fetch_paginated(
        f"/courses/{canvas_course_id}/assignments",
        params={"per_page": 50},
    )


async def fetch_submissions(canvas_course_id: int) -> list:
    """Fetch all student submissions for a course."""
    return await fetch_paginated(
        f"/courses/{canvas_course_id}/students/submissions",
        params={"student_ids[]": "all", "per_page": 50},
    )


async def fetch_assignment_submissions(canvas_course_id: int, canvas_assignment_id: int, include_comments: bool = False) -> list:
    """Fetch submissions for a specific assignment (includes body text)."""
    params = {"per_page": 50}
    if include_comments:
        params["include[]"] = "submission_comments"
    return await fetch_paginated(
        f"/courses/{canvas_course_id}/assignments/{canvas_assignment_id}/submissions",
        params=params,
    )


async def fetch_discussion_entries(canvas_course_id: int, topic_id: int) -> list:
    """Fetch all entries (posts) for a discussion topic."""
    return await fetch_paginated(
        f"/courses/{canvas_course_id}/discussion_topics/{topic_id}/entries",
        params={"per_page": 50},
    )


async def fetch_discussion_full_topic(canvas_course_id: int, topic_id: int) -> dict:
    """Fetch full discussion topic view — includes nested replies and participant list."""
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(
            f"{CANVAS_BASE_URL}/courses/{canvas_course_id}/discussion_topics/{topic_id}/view",
            headers=headers(),
        )
        resp.raise_for_status()
        return resp.json()
