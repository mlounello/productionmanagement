import { z } from "zod";

export function parseConfirmedProductionName(data: FormData) {
  return z.object({
    first:z.string().trim().min(1,"Enter the first name you go by.").max(80),
    last:z.string().trim().max(80),
    confirmed:z.literal("on",{errorMap:()=>({message:"Confirm the name that will appear on the face sheet and rosters."})}),
  }).safeParse({
    first:data.get("displayFirstName"),last:data.get("displayLastName") ?? "",confirmed:data.get("confirmDisplayName"),
  });
}
