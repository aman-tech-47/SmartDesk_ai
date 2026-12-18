export function ReadOnlyNotice() {
  return (
    <div className="alert alert-info" role="status">
      <span>
        You have view-only access in this workspace. You can browse content, but
        you cannot create, edit, or delete items.
      </span>
    </div>
  );
}
