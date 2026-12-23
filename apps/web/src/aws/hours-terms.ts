// The four hour terms, as approved by the Product Owner (2026-12-21). One place, used by every Dashboard card, table, report note and export so the words never drift.
// Verification and billing approval stay separate: Verified Hours is evidence; Billing-Approved Hours is a person's decision in the billing workflow.
export const HOURS_TERMS = {
  worked: { label: "Worked Hours", def: "Recorded time spent providing services." },
  verified: { label: "Verified Hours", def: "Worked time supported by the existing accepted visit-verification evidence." },
  billable: { label: "Billable Hours", def: "Hours eligible for billing under applicable rules." },
  approved: { label: "Billing-Approved Hours", def: "Hours approved through the agency's billing workflow." },
} as const;
