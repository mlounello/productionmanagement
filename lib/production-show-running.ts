export const showPhases = ["preset","places","show","post_show"] as const;
export const showKinds = ["checklist","cue","blocking"] as const;
export const showStates = ["pending","complete","issue","skipped"] as const;

export const showPhaseLabels = {
  preset:"Preset",
  places:"House and places",
  show:"Show",
  post_show:"Post-show",
};

export const showKindLabels = {
  checklist:"Checklist task",
  cue:"Run cue",
  blocking:"Blocking note",
};

export const showStateLabels = {
  pending:"Pending",
  complete:"Complete",
  issue:"Issue to follow up",
  skipped:"Skipped",
};

export function showStepsForEvent<T extends {
  calendar_item_id:string|null;phase:typeof showPhases[number];position:number;title:string;active:boolean;
}>(items:T[], eventId:string|null):T[] {
  return items.filter(item=>item.active && (item.calendar_item_id === null || item.calendar_item_id === eventId))
    .sort((a,b)=>showPhases.indexOf(a.phase)-showPhases.indexOf(b.phase)
      || a.position-b.position || a.title.localeCompare(b.title,undefined,{numeric:true}));
}
