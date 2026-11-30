export function matchChoice(number, round, ring, previousNumber) {
  number = String(number ?? "").trim();
  const changed = number !== String(previousNumber ?? "");
  round = changed ? 1 : Number(round);
  if (!number || !Number.isSafeInteger(round) || round < 1)
    throw new Error("Enter a match number and a positive integer round.");
  const warnings = [];
  if (!number.startsWith(String(ring)))
    warnings.push(`Match ${number} does not start with Ring ${ring}. Check the match number.`);
  if (round > 3) warnings.push(`Round ${round} is above the usual range of 1–3. The value is allowed.`);
  return {number,round,changed,warnings};
}

export function matchRoundPhase(match) {
  if (match?.status === "paused") return "stopped";
  if (["completed", "cancelled"].includes(match?.status) ||
      (Number.isFinite(match?.recordingEnd) && match.recordingEnd > 0)) return "finished";
  return match?.status === "active" && Number.isFinite(match.recordingStart) && match.recordingStart > 0
    ? "running" : "ready";
}
