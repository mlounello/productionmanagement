type Window = {
  id:string;
  recurrence_type:"date"|"weekly";
  event_date:string|null;
  day_of_week:number|null;
  starts_at:string;
  ends_at:string;
};
type Answer = {
  window_id:string;
  availability:string;
  unavailable:{starts_at:string;ends_at:string}[];
};
type Availability = {
  person_id:string;
  windows:Window[];
  answers:Answer[];
  one_off:(Answer & {occurrence_date:string})[];
};
export type BookCallReview = {
  roster:{person_id:string;full_name:string;call_at:string;ends_at:string}[];
  overlaps:{person_id:string;event_id:string;title:string;call_at:string}[];
  availability:Availability[];
  calendar:{starts_on:string;ends_on:string;excluded_dates:string[]}|null;
};

const localClock = /^([01]\d|2[0-3]):[0-5]\d/;
const dayMilliseconds = 24 * 60 * 60 * 1000;
const wallTime = (date:string,clock:string) => Date.parse(`${date}T${clock.slice(0,5)}:00Z`);

export function reviewCallAvailability(
  availability: Availability | undefined, calendar: BookCallReview["calendar"],
  localStart: string, localEnd: string,
) {
  const start = Date.parse(`${localStart}:00Z`);
  const end = Math.max(start + 1,Date.parse(`${localEnd}:00Z`));
  if (!availability || !Number.isFinite(start) || !Number.isFinite(end)) return {reviewed:false,conflicts:[]};

  const excluded = new Set(calendar?.excluded_dates ?? []);
  const firstDay = Date.parse(`${localStart.slice(0,10)}T00:00:00Z`);
  const lastDay = Date.parse(`${localEnd.slice(0,10)}T00:00:00Z`);
  const matchingAnswers = new Map(availability.answers.map(answer=>[answer.window_id,answer]));
  const datedAnswers = new Map(availability.one_off.map(answer=>[`${answer.window_id}/${answer.occurrence_date}`,answer]));
  const conflicts = new Set<string>();
  let reviewed = false;
  for (let day=firstDay;day<=lastDay;day+=dayMilliseconds) {
    const occurrence = new Date(day);
    const date = occurrence.toISOString().slice(0,10);
    for (const window of availability.windows) {
      const matches = window.recurrence_type === "date" ? date === window.event_date
        : calendar && date >= calendar.starts_on && date <= calendar.ends_on && !excluded.has(date)
          && occurrence.getUTCDay() === window.day_of_week;
      if (!matches || !localClock.test(window.starts_at) || !localClock.test(window.ends_at)) continue;
      const windowStart = wallTime(date,window.starts_at);
      const windowEnd = wallTime(date,window.ends_at);
      const answer = datedAnswers.get(`${window.id}/${date}`) ?? matchingAnswers.get(window.id);
      if (!answer || !answer.availability || windowStart >= end || windowEnd <= start) continue;
      reviewed = true;
      const unavailable = answer.availability === "unavailable" ? [window]
        : answer.availability === "partially_available" ? answer.unavailable : [];
      for (const range of unavailable) {
        if (!localClock.test(range.starts_at) || !localClock.test(range.ends_at)) continue;
        if (wallTime(date,range.starts_at) < end && wallTime(date,range.ends_at) > start) {
          conflicts.add(`${date} · ${range.starts_at.slice(0,5)}–${range.ends_at.slice(0,5)}`);
        }
      }
    }
  }
  return {reviewed,conflicts:[...conflicts].sort()};
}

export type ReportedConflict = { person_id: string; name: string; reasons: string[] };

/**
 * Everyone called to an event who has reported unavailability that overlaps their call, or who is also
 * called to another event at the same time. `toLocal` formats an ISO instant as the production's local
 * "YYYY-MM-DDTHH:mm". Staff-only data: never send this to participants.
 */
export function reportedConflicts(review: BookCallReview, toLocal: (iso: string) => string): ReportedConflict[] {
  const responses = new Map(review.availability.map(response => [response.person_id, response]));
  const result: ReportedConflict[] = [];
  for (const person of review.roster) {
    const availability = reviewCallAvailability(responses.get(person.person_id), review.calendar, toLocal(person.call_at), toLocal(person.ends_at));
    const reasons = [
      ...availability.conflicts.map(conflict => `Reported unavailable · ${conflict}`),
      ...review.overlaps.filter(other => other.person_id === person.person_id)
        .map(other => `Also called to ${other.title} at ${toLocal(other.call_at).replace("T", " ")}`),
    ];
    if (reasons.length) result.push({ person_id: person.person_id, name: person.full_name, reasons });
  }
  return result;
}

/**
 * Publishing a draft event with unreviewed conflicts needs an explicit "I've reviewed these" tick.
 * It is a speed bump, not a block: once acknowledged, publishing always proceeds.
 */
export function needsConflictAcknowledgement(input: { wasPublished: boolean; publishing: boolean; conflictCount: number; acknowledged: boolean }) {
  return input.publishing && !input.wasPublished && input.conflictCount > 0 && !input.acknowledged;
}
