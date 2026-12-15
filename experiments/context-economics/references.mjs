// Resolve explicit references within the Room snapshot. Callers own the
// independent list of references required by a particular task.
export function resolveRoomReferences(state, manifest) {
  const inRoom = (item) => item.roomId === state.room.id && item.tenantId === state.room.tenantId;
  const messages = [...new Set(manifest.messageIds)].map((id) => ({
    id, record: state.messages.find((item) => item.id === id && inRoom(item)),
  }));
  const artifacts = [...new Set(manifest.artifactIds)].map((id) => {
    const record = state.artifacts.find((item) => item.id === id && inRoom(item));
    const head = record?.versions.find((item) => item.version === record.currentVersion);
    return { id, record, head };
  });
  return { messages, artifacts };
}
