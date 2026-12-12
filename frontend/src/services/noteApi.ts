import { apiRequest } from "./apiClient";
import type {
  Note,
  NoteCreatePayload,
  NoteListResponse,
  NoteQueryParams,
  NoteUpdatePayload,
} from "../types/api";

function buildQuery(params: NoteQueryParams): string {
  const searchParams = new URLSearchParams();
  searchParams.set("workspace_id", params.workspace_id);
  if (params.search && params.search.trim()) {
    searchParams.set("search", params.search.trim());
  }
  if (params.project_id) {
    searchParams.set("project_id", params.project_id);
  }
  if (params.event_id) {
    searchParams.set("event_id", params.event_id);
  }
  if (params.page && params.page > 1) {
    searchParams.set("page", String(params.page));
  }
  if (params.page_size) {
    searchParams.set("page_size", String(params.page_size));
  }
  return searchParams.toString();
}

export const noteApi = {
  list(params: NoteQueryParams): Promise<NoteListResponse> {
    return apiRequest<NoteListResponse>(`/notes?${buildQuery(params)}`);
  },

  get(noteId: string): Promise<Note> {
    return apiRequest<Note>(`/notes/${noteId}`);
  },

  create(payload: NoteCreatePayload): Promise<Note> {
    return apiRequest<Note>("/notes", {
      method: "POST",
      body: payload,
    });
  },

  update(noteId: string, payload: NoteUpdatePayload): Promise<Note> {
    return apiRequest<Note>(`/notes/${noteId}`, {
      method: "PATCH",
      body: payload,
    });
  },

  remove(noteId: string): Promise<void> {
    return apiRequest<void>(`/notes/${noteId}`, {
      method: "DELETE",
    });
  },
};
