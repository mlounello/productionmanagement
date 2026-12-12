// An event that has calls is shown only to people (or groups) that at least one call is for.
// An event with no calls at all is shown to its audience as usual.
export function eventVisibleThroughCalls<T>(callsForEvent: readonly T[], canSeeCall: (call: T) => boolean) {
  return callsForEvent.length === 0 || callsForEvent.some(canSeeCall);
}
