export function assignmentConfirmationExempt(input: {
  isGuestArtist: boolean;
  isSienaEmployee: boolean;
}) {
  return input.isGuestArtist || input.isSienaEmployee;
}

export function assignmentUsesStudentAcceptance(input: {
  personType: string;
  isGuestArtist: boolean;
  isSienaEmployee: boolean;
}) {
  return input.personType === "student" && !assignmentConfirmationExempt(input);
}

export function temporaryEmployeeOnboardingLabel(input: {
  workflow_status: string;
  hr_onboarding_status: string | null;
}) {
  if (input.workflow_status === "cancelled") return "Canceled";
  if (input.hr_onboarding_status === "complete" || input.workflow_status === "siena_signed") return "Onboarding Complete";
  if (input.hr_onboarding_status === "onboarding" || input.workflow_status === "contract_signed_returned") return "HR Onboarding";
  if (input.hr_onboarding_status === "submitted_to_hr" || input.workflow_status === "contract_sent") return "Submitted to HR";
  return "HR Onboarding Not Started";
}
