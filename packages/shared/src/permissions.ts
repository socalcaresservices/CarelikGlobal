import { z } from "zod";

export const permissionSchema = z.enum([
  "organization.read",
  "organization.update",
  "membership.read",
  "membership.invite",
  "membership.update",
  "membership.remove",
  "settings.read",
  "settings.update",
  "audit.read",
  "files.read",
  "files.create",
  "files.delete",
  "clients.read",
  "clients.update",
  "shifts.read",
  "shifts.update",
  "credentials.read",
  "credentials.update",
  "authorizations.read",
  "authorizations.update",
  "services.read",
  "services.update",
  "incidents.read",
  "incidents.create",
  "incidents.update",
  "applicants.read",
  "applicants.update",
  "skills.read",
  "skills.update",
  "languages.read",
  "languages.update",
  "clients.names.read",
  "clients.names.manage",
  "clients.manage",
  "authorizations.rates.manage",
  "caregivers.manage",
  "services.manage",
  "assignments.manage",
  "shifts.manage",
  "continuity.export",
  "documents.read",
  "documents.manage",
  "documents.manage_own",
  "documents.review_own",
  "visits.read",
  "visits.manage",
  "assignments.read",
  "assignments.update",
  "billing.read",
  "billing.update",
  "billing.visits.read",
  "billing.approve",
  "billing.submit",
  "billing.rounding.manage",
  "care_requests.read",
  "care_requests.manage",
  "availability.manage_own",
  // Caregiver-readiness release (infra/aws/db migrations 0039-0043). The database is the authority.
  "availability.read",
  "availability.review",
  "availability.override",
  "caregiver_services.read",
  "caregiver_services.read_own",
  "caregiver_services.approve",
  "documents.requirements.manage",
  "readiness.read",
  "readiness.manage",
  "matching.read",
  "matching.manage",
  "experience.report_own",
  // Account administration (infra/aws/db migration 0048): see sign-in status, disable/enable sign-ins. Organization owner only.
  "accounts.manage",
  // Caregiver compliance (infra/aws/db migration 0055): verify background-check clearance; change a recorded hire date. Administrator only.
  "caregivers.compliance.manage",
  "caregivers.compliance.extend",
  // Report export (infra/aws/db migration 0069): download report data; every export is recorded. Organization owner and manager.
  "reports.export",
  // Staff management (infra/aws/db migration 0086): the directory, staff types, supported system roles and staff history. Organization owner only.
  "staff.read",
  "staff.manage",
  // Sign-in override (infra/aws/db pending migration 0090): approve a caregiver for work before their first app sign-in, with a reason. Never for the background check. Owner and administrator.
  // This key must be known to the web build BEFORE migration 0090 is applied anywhere (an unknown permission from the server would not parse).
  "caregivers.signin_override",
  // Concurrent Care approvals (infra/aws/db pending migration 0161). Known to the web build BEFORE the migration is applied anywhere.
  "concurrent_care.approve",
  "concurrent_care.reasons",
  // Operational overrides (infra/aws/db pending migration 0163): delegate override decisions, set the agency work-hour policy and worker requirement rules. Organization owner only.
  // Known to the web build BEFORE the migration is applied anywhere.
  "overrides.manage",
  // Office access (pending migration 0171): read-only caregiver records inside one's own offices; given to a Scheduler only while limits apply.
  "caregivers.read"
]);

export type Permission = z.infer<typeof permissionSchema>;

export const systemRoleSchema = z.enum([
  "platform_owner",
  "organization_owner",
  "organization_admin",
  "manager",
  "scheduler",
  "coordinator",
  "staff",
  "caregiver",
  "read_only"
]);

export type SystemRole = z.infer<typeof systemRoleSchema>;
