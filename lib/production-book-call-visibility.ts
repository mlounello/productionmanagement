// Who sees an event in the Book:
// - It has calls: only people (or groups) at least one call is for.
// - No calls, but an audience was chosen on the event: that audience (handled by the caller's audience filter).
// - No calls and no audience: nobody. An empty audience never means "everyone".
export function eventVisibleThroughCalls<T>(callsForEvent: readonly T[], canSeeCall: (call: T) => boolean, hasEventAudience = false) {
  if (callsForEvent.length === 0) return hasEventAudience;
  return callsForEvent.some(canSeeCall);
}
