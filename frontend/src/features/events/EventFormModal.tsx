import { useEffect, useState, type FormEvent } from "react";
import { usePermissions } from "../../app/permissions";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { Modal } from "../../components/ui/Modal";
import { ApiError } from "../../services/apiClient";
import { eventApi } from "../../services/eventApi";
import { workspaceApi } from "../../services/workspaceApi";
import type { WorkspaceEvent, WorkspaceMember } from "../../types/api";
import {
  fromDateTimeLocalValue,
  toDateTimeLocalValue,
} from "../tasks/TaskBadges";
import { getDefaultTimezone, getTimezoneOptions } from "./EventHelpers";

interface EventFormModalProps {
  isOpen: boolean;
  workspaceId: string;
  event?: WorkspaceEvent | null;
  defaultDate?: string;
  members?: WorkspaceMember[];
  mode?: "full" | "manage";
  onClose: () => void;
  onSaved: (event: WorkspaceEvent, mode: "create" | "edit") => void;
}

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((id) => setB.has(id));
}

export function EventFormModal({
  isOpen,
  workspaceId,
  event = null,
  defaultDate = "",
  members: providedMembers,
  mode = "full",
  onClose,
  onSaved,
}: EventFormModalProps) {
  const isEdit = Boolean(event);
  const isManage = isEdit && mode === "manage";
  const defaultTz = getDefaultTimezone();
  const {
    canCreateEvents,
    canEditEventDetails,
    canManageEventParticipants,
  } = usePermissions();
  const canSave = isEdit
    ? isManage
      ? canManageEventParticipants
      : canEditEventDetails
    : canCreateEvents;

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [timezone, setTimezone] = useState(defaultTz);
  const [locationOrUrl, setLocationOrUrl] = useState("");
  const [participantIds, setParticipantIds] = useState<string[]>([]);

  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>(
    providedMembers ?? []
  );
  const [titleError, setTitleError] = useState<string | null>(null);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const initialParticipantIds = event
    ? event.participants.map((p) => p.user_id)
    : [];

  useEffect(() => {
    if (!isOpen) return;
    setTitle(event?.title ?? "");
    setDescription(event?.description ?? "");
    setStartsAt(
      event
        ? toDateTimeLocalValue(event.starts_at)
        : defaultDate
        ? `${defaultDate}T09:00`
        : ""
    );
    setEndsAt(
      event
        ? toDateTimeLocalValue(event.ends_at)
        : defaultDate
        ? `${defaultDate}T10:00`
        : ""
    );
    setTimezone(event?.timezone ?? getDefaultTimezone());
    setLocationOrUrl(event?.location_or_url ?? "");
    setParticipantIds(
      event ? event.participants.map((p) => p.user_id) : []
    );
    setTitleError(null);
    setScheduleError(null);
    setSubmitError(null);
  }, [isOpen, event, defaultDate]);

  useEffect(() => {
    if (providedMembers) {
      setWorkspaceMembers(providedMembers);
      return;
    }
    if (!isOpen || !workspaceId) return;
    let cancelled = false;
    workspaceApi
      .listMembers(workspaceId)
      .then((list) => {
        if (!cancelled) setWorkspaceMembers(list);
      })
      .catch(() => {
        if (!cancelled) setWorkspaceMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceId, providedMembers]);

  const initialStarts = event
    ? toDateTimeLocalValue(event.starts_at)
    : defaultDate
    ? `${defaultDate}T09:00`
    : "";
  const initialEnds = event
    ? toDateTimeLocalValue(event.ends_at)
    : defaultDate
    ? `${defaultDate}T10:00`
    : "";
  const initialTz = event?.timezone ?? defaultTz;

  const isDirty = isManage
    ? !sameIdSet(participantIds, initialParticipantIds)
    : title !== (event?.title ?? "") ||
      description !== (event?.description ?? "") ||
      startsAt !== initialStarts ||
      endsAt !== initialEnds ||
      timezone !== initialTz ||
      locationOrUrl !== (event?.location_or_url ?? "") ||
      !sameIdSet(participantIds, initialParticipantIds);

  const toggleParticipant = (userId: string) => {
    setParticipantIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId]
    );
  };

  const handleCancel = () => {
    if (isDirty && !window.confirm("Discard unsaved changes?")) {
      return;
    }
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setTitleError(null);
    setScheduleError(null);
    setSubmitError(null);
    if (!canSave) {
      setSubmitError("You do not have permission to save events in this workspace.");
      return;
    }

    const cleanedTitle = title.trim();
    if (!isManage && !cleanedTitle) {
      setTitleError("Event title is required.");
      return;
    }

    const startIso = fromDateTimeLocalValue(startsAt) ?? "";
    const endIso = fromDateTimeLocalValue(endsAt) ?? "";
    if (!isManage && (!startIso || !endIso)) {
      setScheduleError("Start and end date/time are required.");
      return;
    }
    if (!isManage && startIso && endIso && new Date(endIso) <= new Date(startIso)) {
      setScheduleError("End date/time must be after start date/time.");
      return;
    }

    setSubmitting(true);
    try {
      const cleanedDescription = description.trim() || null;
      const cleanedLocation = locationOrUrl.trim() || null;

      if (event) {
        const updated = await eventApi.update(
          event.id,
          isManage
            ? { participant_ids: participantIds }
            : {
                title: cleanedTitle,
                description: cleanedDescription,
                starts_at: startIso,
                ends_at: endIso,
                timezone,
                location_or_url: cleanedLocation,
                participant_ids: participantIds,
              }
        );
        onSaved(updated, "edit");
      } else {
        const created = await eventApi.create({
          workspace_id: workspaceId,
          title: cleanedTitle,
          description: cleanedDescription,
          starts_at: startIso,
          ends_at: endIso,
          timezone,
          location_or_url: cleanedLocation,
          participant_ids: participantIds,
        });
        onSaved(created, "create");
      }
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : "Could not save event."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const timezoneOptions = getTimezoneOptions(timezone);

  if (!isOpen || !canSave) return null;

  return (
    <Modal
      title={
        isManage
          ? "Manage Participants"
          : isEdit
          ? "Edit Event"
          : "Create Event"
      }
      isOpen={isOpen}
      isDirty={isDirty}
      onClose={onClose}
    >
      {submitError && <ErrorAlert message={submitError} />}
      <form onSubmit={handleSubmit} noValidate>
        {!isManage && (
          <>
            <div className="form-group">
              <label htmlFor="event-title-input" className="form-label">
                Event Title <span className="text-danger">*</span>
              </label>
              <input
                id="event-title-input"
                type="text"
                className="form-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Product Launch Workshop"
                maxLength={200}
                required
              />
              {titleError && <span className="field-error">{titleError}</span>}
            </div>

            <div className="form-group">
              <label htmlFor="event-description-input" className="form-label">
                Description
              </label>
              <textarea
                id="event-description-input"
                className="form-input"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Agenda, goals, or preparation notes..."
              />
            </div>

            <div className="form-two-col">
              <div className="form-group">
                <label htmlFor="event-starts-input" className="form-label">
                  Start Date &amp; Time{" "}
                  <span className="text-danger">*</span>
                </label>
                <input
                  id="event-starts-input"
                  type="datetime-local"
                  className="form-input"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="event-ends-input" className="form-label">
                  End Date &amp; Time{" "}
                  <span className="text-danger">*</span>
                </label>
                <input
                  id="event-ends-input"
                  type="datetime-local"
                  className="form-input"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  required
                />
              </div>
            </div>
            {scheduleError && (
              <div className="field-error" style={{ marginBottom: 12 }}>
                {scheduleError}
              </div>
            )}

            <div className="form-two-col">
              <div className="form-group">
                <label htmlFor="event-timezone-select" className="form-label">
                  Timezone
                </label>
                <select
                  id="event-timezone-select"
                  className="form-input"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                >
                  {timezoneOptions.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="event-location-input" className="form-label">
                  Location / Meeting Link
                </label>
                <input
                  id="event-location-input"
                  type="text"
                  className="form-input"
                  value={locationOrUrl}
                  onChange={(e) => setLocationOrUrl(e.target.value)}
                  placeholder="Room B or https://meet..."
                  maxLength={500}
                />
              </div>
            </div>
          </>
        )}

        <div className="form-group">
          <span className="form-label">Workspace Members</span>
          {workspaceMembers.length === 0 ? (
            <span className="text-muted-sm">No workspace members loaded.</span>
          ) : (
            <div className="checkbox-list">
              {workspaceMembers.map((member) => (
                <label key={member.user_id} className="checkbox-item">
                  <input
                    type="checkbox"
                    checked={participantIds.includes(member.user_id)}
                    onChange={() => toggleParticipant(member.user_id)}
                  />
                  <span>{member.full_name}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleCancel}
            disabled={submitting}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting
              ? isEdit
                ? "Updating..."
                : "Saving..."
              : isEdit
              ? "Update Event"
              : "Save Event"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
