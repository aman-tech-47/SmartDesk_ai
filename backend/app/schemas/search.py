from typing import Literal
from uuid import UUID

from pydantic import BaseModel

SearchEntityType = Literal["task", "project", "event", "note"]


class SearchResultItem(BaseModel):
    """Unified global search result item."""

    entity_type: SearchEntityType
    id: UUID
    title: str
    subtitle: str | None = None


class GlobalSearchResponse(BaseModel):
    """Global workspace search response."""

    query: str
    results: list[SearchResultItem]
