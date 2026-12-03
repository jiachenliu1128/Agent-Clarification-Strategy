// Both researcher exports and participant downloads use the same grouped format.
export function groupResults(rows) {
  const participants = {};
  for (const { participant_id, submitted_at, nickname, result } of rows) {
    participants[participant_id] ??= { results: {} };
    if (nickname) participants[participant_id].nickname = nickname;
    const { scenario, ...details } = result;
    participants[participant_id].results[scenario] = {
      ...details,
      ...(submitted_at ? { submitted_at } : {}),
    };
  }
  return participants;
}
