import {
  CfnOutput,
  CfnParameter,
  Duration,
  RemovalPolicy,
  Stack,
  Validations,
  type StackProps,
} from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { AccessLogFormat } from "aws-cdk-lib/aws-apigateway";
import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import { HttpJwtAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as iam from "aws-cdk-lib/aws-iam";
import * as snsLib from "aws-cdk-lib/aws-sns";
import * as snsSubs from "aws-cdk-lib/aws-sns-subscriptions";
import * as sesLib from "aws-cdk-lib/aws-ses";
import * as kmsLib from "aws-cdk-lib/aws-kms";
import type * as kms from "aws-cdk-lib/aws-kms";
import type * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cognitoIssuer } from "./auth-contract.js";
import { APPROVED_PUBLIC_ROUTE_KEYS, PUBLIC_ROUTE_ACKNOWLEDGEMENT } from "./public-routes.js";
import { assertDatabaseConfig, assertVerified, customOriginsFor, notificationEmailOf, type OgeviaEnvironmentConfig } from "./config.js";
import {
  SIGNATURE_OBJECT_KEY_PATTERN,
  signatureBucketName,
  DOCUMENT_OBJECT_KEY_PATTERN,
  CLIENT_DOCUMENT_OBJECT_KEY_PATTERN,
  LOGO_OBJECT_KEY_PATTERN,
} from "./evidence-storage-stack.js";
import { ExistingFoundation } from "./existing-foundation.js";

export interface ServiceVerificationApiStackProps extends StackProps {
  readonly config: OgeviaEnvironmentConfig;
  readonly evidenceKey: kms.IKey;
  /** Extra browser origins (e.g. the CloudFront test-slice origin). */
  readonly extraAllowedOrigins?: readonly string[];
  /** Extra approved app clients (e.g. the test-slice client) for the JWT audience. Ignored when `authority` is given. */
  readonly extraAppClientIds?: readonly string[];
  /**
   * A DEDICATED user pool (production, lib/auth-stack.ts). When given, the JWT authorizer's issuer, its audience (exactly these clients),
   * the Lambda's COGNITO_* settings and both identity-function permissions come from it, and the legacy shared pool and legacy client
   * are NOT accepted. `forbiddenUserPoolIds` (the shared pilot pool) is passed to the Lambda, which refuses to start on one of them.
   */
  readonly authority?: {
    readonly userPoolId: string;
    readonly userPoolArn: string;
    readonly appClientIds: readonly string[];
    readonly forbiddenUserPoolIds: readonly string[];
  };
  /**
   * The application database secret this API reads. Production passes the secret
   * created by DatabaseSecretStack. Omitted ONLY for the pilot/test slice, which
   * keeps using the existing manually created secret; production never falls
   * back to it (enforced below).
   */
  readonly appDatabaseSecret?: secretsmanager.ISecret;
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
/** The real Service Verification handler (apps/sv-api), bundled by esbuild at synth. */
export const HANDLER_ENTRY = resolve(REPO_ROOT, "apps/sv-api/src/index.ts");
export const IDENTITY_HANDLER_ENTRY = resolve(REPO_ROOT, "apps/sv-api/src/identity-handler.ts");
export const EMAIL_HANDLER_ENTRY = resolve(REPO_ROOT, "apps/sv-api/src/email-index.ts");

/**
 * Caregiver invitations (0025). Fixed name so the Lambda VPC endpoint policy
 * (NetworkEgress stack) can name this one function without a cross-stack export.
 */
export function identityFunctionName(config: Pick<OgeviaEnvironmentConfig, "envName">): string {
  return `Ogevia-${config.envName}-IdentityAdmin`;
}

/** Release Train 2: the notification email function (exists only when the environment names a sender). Fixed name so the Lambda endpoint policy can name it. */
/** The SES configuration set created for bounce handling (0134). */
export function emailConfigurationSetName(config: Pick<OgeviaEnvironmentConfig, "envName">): string {
  return `Ogevia-${config.envName}-Email`;
}

export function emailFunctionName(config: Pick<OgeviaEnvironmentConfig, "envName">): string {
  return `Ogevia-${config.envName}-NotificationEmail`;
}

/**
 * Service Verification routes from docs/aws/MIGRATION_PLAN.md section 4. Every
 * route requires a Cognito access token; tenant/role checks happen server-side.
 */
export const SERVICE_VERIFICATION_ROUTES: ReadonlyArray<{
  readonly method: apigw.HttpMethod;
  readonly path: string;
  readonly public?: boolean;
  /** Added to an environment's API only when that environment's `features` switch is on. */
  readonly feature?: "parentPortalOffice" | "staffManagement" | "signInOverride" | "bulkImport" | "staffDuplicates" | "liveTestRepairs" | "requestCleanup" | "offices" | "officeAssignments" | "assignmentHistory" | "shiftSwap" | "notifications" | "invitationBranding" | "importRollback" | "operationsReadiness" | "openShiftSms" | "serviceLocation" | "readinessOverrides" | "homeLabels" | "serviceAddresses" | "authorizationWorklist" | "signatureEmail" | "caregiverSignIn" | "coverageReadiness" | "seriesDecisions" | "careDecisions" | "familyAccess" | "familySigning" | "language" | "serviceDelivery" | "cprTbReceived" | "officeAccess" | "officeProfile" | "shiftExceptions" | "assignmentRequests";
}> = [
  { method: apigw.HttpMethod.GET, path: "/v1/me" },
  { method: apigw.HttpMethod.GET, path: "/v1/visits/active" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/assigned" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/services" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/end" },
  // Signature PNG travels in this request: Lambda validates, hashes and writes
  // it to S3 (SSE-KMS), then registers + confirms in one DB transaction.
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/confirm" },
  { method: apigw.HttpMethod.GET, path: "/v1/visits" },
  { method: apigw.HttpMethod.GET, path: "/v1/visits/{visitId}/corrections" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/corrections" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/close" },
  { method: apigw.HttpMethod.GET, path: "/v1/visits/{visitId}/signature" },
  { method: apigw.HttpMethod.GET, path: "/v1/reports/monthly-service-summary" },
  { method: apigw.HttpMethod.GET, path: "/v1/reports/monthly-approval-summary" },
  { method: apigw.HttpMethod.GET, path: "/v1/reports/correction-history" },
  { method: apigw.HttpMethod.GET, path: "/v1/billing-review" },
  { method: apigw.HttpMethod.POST, path: "/v1/me/display-name" },
  { method: apigw.HttpMethod.GET, path: "/v1/branding" },
  { method: apigw.HttpMethod.POST, path: "/v1/branding" },
  { method: apigw.HttpMethod.GET, path: "/v1/attention" },
  { method: apigw.HttpMethod.GET, path: "/v1/reports/utilisation" },
  { method: apigw.HttpMethod.POST, path: "/v1/branding/letterhead" },
  { method: apigw.HttpMethod.POST, path: "/v1/branding/logo" },
  { method: apigw.HttpMethod.POST, path: "/v1/branding/logo/clear" },
  { method: apigw.HttpMethod.GET, path: "/v1/branding/logo" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/directory" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/legal-name" },
  // Client and authorization administration (0022).
  { method: apigw.HttpMethod.GET, path: "/v1/client-types" },
  { method: apigw.HttpMethod.POST, path: "/v1/client-types" },
  { method: apigw.HttpMethod.GET, path: "/v1/services" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/details" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/status" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/authorizations" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/authorizations" },
  { method: apigw.HttpMethod.POST, path: "/v1/authorizations/{authorizationId}/amend" },
  // Care Team and services (0023).
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/details" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/status" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregiver-employment" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/employment-status" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/employment-status" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/invitation" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/invitation/resend" },
  { method: apigw.HttpMethod.GET, path: "/v1/onboarding/overview" },
  { method: apigw.HttpMethod.GET, path: "/v1/onboarding/requirements" },
  { method: apigw.HttpMethod.POST, path: "/v1/onboarding/requirements" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/onboarding" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/onboarding/start" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/onboarding/items" },
  { method: apigw.HttpMethod.GET, path: "/v1/accounts" },
  { method: apigw.HttpMethod.POST, path: "/v1/accounts/{userId}/disable" },
  { method: apigw.HttpMethod.POST, path: "/v1/accounts/{userId}/enable" },
  // Staff management (0086).
  { method: apigw.HttpMethod.GET, path: "/v1/staff-types", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff-types", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff-types/{staffTypeId}/rename", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff-types/{staffTypeId}/active", feature: "staffManagement" },
  { method: apigw.HttpMethod.GET, path: "/v1/staff", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff/{profileId}", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff-members/{userId}/profile", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff/{profileId}/invitation", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff/{profileId}/invitation/resend", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff-roles/{userId}", feature: "staffManagement" },
  { method: apigw.HttpMethod.GET, path: "/v1/role-permissions", feature: "staffManagement" },
  { method: apigw.HttpMethod.GET, path: "/v1/staff-audit", feature: "staffManagement" },
  { method: apigw.HttpMethod.POST, path: "/v1/me/staff-invitations/{organizationId}/accept", feature: "staffManagement" },   // 0087: the invited person accepts
  { method: apigw.HttpMethod.GET, path: "/v1/shifts" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts" },
  { method: apigw.HttpMethod.GET, path: "/v1/shift-series/preview" },
  { method: apigw.HttpMethod.GET, path: "/v1/shift-series" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-series" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-series/{seriesId}/change" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-series/{seriesId}/end" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-series/{seriesId}/extend" },
  { method: apigw.HttpMethod.GET, path: "/v1/hour-limits" },
  { method: apigw.HttpMethod.POST, path: "/v1/hour-limits" },
  { method: apigw.HttpMethod.GET, path: "/v1/work-hour-policy" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregiver-load" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/makeup" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/reschedule" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/callout" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/caregiver" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/cancel" },
  { method: apigw.HttpMethod.GET, path: "/v1/shifts/{shiftId}/coverage" },
  { method: apigw.HttpMethod.GET, path: "/v1/my-shifts" },
  { method: apigw.HttpMethod.POST, path: "/v1/my-shifts/{shiftId}/callout" },
  // Wave 1 (0050, 0051): open-shift pick-up and the agency's versioned schedule-variance rule. JWT like every staff route.
  { method: apigw.HttpMethod.GET, path: "/v1/open-shifts" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/pickup" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/pickup/withdraw" },
  { method: apigw.HttpMethod.GET, path: "/v1/shift-pickups" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-pickups/{requestId}/confirm" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-pickups/{requestId}/decline" },
  { method: apigw.HttpMethod.GET, path: "/v1/shifts-to-reconcile" },
  { method: apigw.HttpMethod.GET, path: "/v1/visits/{visitId}/authorization-review" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/authorization-review/resolve" },
  { method: apigw.HttpMethod.GET, path: "/v1/client-document-types" },
  { method: apigw.HttpMethod.POST, path: "/v1/client-document-types" },
  { method: apigw.HttpMethod.POST, path: "/v1/client-document-requirements" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/documents" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/documents/{documentTypeId}/versions" },
  { method: apigw.HttpMethod.POST, path: "/v1/client-document-versions/{versionId}/review" },
  { method: apigw.HttpMethod.GET, path: "/v1/client-document-versions/{versionId}/file" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/readiness" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/stage" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/service-holds" },
  { method: apigw.HttpMethod.POST, path: "/v1/client-service-holds/{holdId}/release" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/audit" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/issue-history" },
  { method: apigw.HttpMethod.GET, path: "/v1/client-duplicates" },
  { method: apigw.HttpMethod.GET, path: "/v1/reports/agency-performance" },
  { method: apigw.HttpMethod.GET, path: "/v1/reports/audit" },
  { method: apigw.HttpMethod.GET, path: "/v1/action-issues" },
  { method: apigw.HttpMethod.GET, path: "/v1/action-issues/history" },
  { method: apigw.HttpMethod.GET, path: "/v1/attention-settings" },
  { method: apigw.HttpMethod.POST, path: "/v1/attention-settings" },
  { method: apigw.HttpMethod.GET, path: "/v1/notifications" },
  { method: apigw.HttpMethod.POST, path: "/v1/notifications/read" },
  { method: apigw.HttpMethod.GET, path: "/v1/notification-settings" },
  { method: apigw.HttpMethod.POST, path: "/v1/notification-settings" },
  { method: apigw.HttpMethod.GET, path: "/v1/authorization-impacts" },
  { method: apigw.HttpMethod.POST, path: "/v1/authorization-impacts/{impactId}/acknowledge" },
  { method: apigw.HttpMethod.GET, path: "/v1/reports/monthly-chain" },
  { method: apigw.HttpMethod.POST, path: "/v1/exports" },
  { method: apigw.HttpMethod.GET, path: "/v1/exports" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/reconcile" },
  { method: apigw.HttpMethod.GET, path: "/v1/visit-rules" },
  { method: apigw.HttpMethod.POST, path: "/v1/visit-rules" },
  // Hire type / scheduling (caregivers.manage) and family relationship (assignments.manage), 0030.
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/employment" },
  // Caregiver compliance (0055): administrator verification, hire date, holds. JWT like every staff route.
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/compliance" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/hire-date" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/background-check/status" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/background-check/verify" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/readiness" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/approve" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/signin-override", feature: "signInOverride" },
  { method: apigw.HttpMethod.GET, path: "/v1/signin-overrides", feature: "signInOverride" },
  { method: apigw.HttpMethod.POST, path: "/v1/imports/{kind}", feature: "bulkImport" },
  // Already live in accepted TEST 0102. They remain gated out of production.
  { method: apigw.HttpMethod.GET, path: "/v1/reports/missing-visits", feature: "liveTestRepairs" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/missing-visit", feature: "liveTestRepairs" },
  { method: apigw.HttpMethod.GET, path: "/v1/business-documents", feature: "liveTestRepairs" },
  { method: apigw.HttpMethod.POST, path: "/v1/business-documents", feature: "liveTestRepairs" },
  { method: apigw.HttpMethod.POST, path: "/v1/checkin", feature: "liveTestRepairs" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/qr-card", feature: "liveTestRepairs" },
  { method: apigw.HttpMethod.GET, path: "/v1/staff/duplicates", feature: "staffDuplicates" },
  { method: apigw.HttpMethod.GET, path: "/v1/staff/merge-preview", feature: "staffDuplicates" },
  { method: apigw.HttpMethod.GET, path: "/v1/staff-merges", feature: "staffDuplicates" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff-merges/{linkId}/undo", feature: "staffDuplicates" },
  { method: apigw.HttpMethod.POST, path: "/v1/staff/{profileId}/merge", feature: "staffDuplicates" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/cpr-tb/extend" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/cpr-tb/extensions" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/cpr-tb/received", feature: "cprTbReceived" },
  { method: apigw.HttpMethod.GET, path: "/v1/compliance/settings" },
  { method: apigw.HttpMethod.POST, path: "/v1/compliance/settings" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/contact" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/signin-link" },
  { method: apigw.HttpMethod.GET, path: "/v1/compliance/holds" },
  { method: apigw.HttpMethod.POST, path: "/v1/compliance/sweep" },
  // Attention by purpose, appearance preferences, authorizations missing a rate (0054). JWT like every staff route.
  { method: apigw.HttpMethod.GET, path: "/v1/attention/overview" },
  { method: apigw.HttpMethod.GET, path: "/v1/appearance" },
  { method: apigw.HttpMethod.POST, path: "/v1/appearance/organization" },
  { method: apigw.HttpMethod.POST, path: "/v1/appearance/me" },
  { method: apigw.HttpMethod.GET, path: "/v1/authorizations/missing-rate" },
  { method: apigw.HttpMethod.POST, path: "/v1/assignments/{assignmentId}/family-relationship" },
  // Continuity pack (0027): continuity.export only; JWT like every staff route.
  { method: apigw.HttpMethod.POST, path: "/v1/continuity/pack" },
  { method: apigw.HttpMethod.GET, path: "/v1/continuity/status" },
  // Outage visit records (0028): visits.manage only.
  { method: apigw.HttpMethod.POST, path: "/v1/outage-visits" },
  { method: apigw.HttpMethod.POST, path: "/v1/outage-visits/not-used" },
  { method: apigw.HttpMethod.GET, path: "/v1/outage-visits/reconciliation" },
  // Billing rounding (0029): policies (Administrator), preview and adjustments (billing approvers).
  { method: apigw.HttpMethod.GET, path: "/v1/billing-rounding/policies" },
  { method: apigw.HttpMethod.POST, path: "/v1/billing-rounding/policies" },
  { method: apigw.HttpMethod.GET, path: "/v1/billing-rounding/preview" },
  { method: apigw.HttpMethod.POST, path: "/v1/billing-rounding/adjustments" },
  { method: apigw.HttpMethod.POST, path: "/v1/billing-rounding/adjustments/{adjustmentId}/void" },
  { method: apigw.HttpMethod.POST, path: "/v1/services" },
  { method: apigw.HttpMethod.POST, path: "/v1/services/{serviceId}/name" },
  { method: apigw.HttpMethod.POST, path: "/v1/services/{serviceId}/status" },
  // Assignments (0024).
  { method: apigw.HttpMethod.GET, path: "/v1/assignments" },
  { method: apigw.HttpMethod.POST, path: "/v1/assignments" },
  { method: apigw.HttpMethod.POST, path: "/v1/assignments/{assignmentId}/end" },
  // 0183: assignment change requests (the caregiver asks, the office decides). Three routes, Owner approval 2026-12-31. OFF unless features.assignmentRequests (needs migration 0183).
  { method: apigw.HttpMethod.GET, path: "/v1/assignment-change-requests", feature: "assignmentRequests" },
  { method: apigw.HttpMethod.POST, path: "/v1/assignment-change-requests", feature: "assignmentRequests" },
  { method: apigw.HttpMethod.POST, path: "/v1/assignment-change-requests/{requestId}/decision", feature: "assignmentRequests" },
  // 0186: swap caregivers between scheduled shifts. One route, Owner approval 2026-12-31. OFF unless features.shiftSwap (needs migration 0186).
  { method: apigw.HttpMethod.POST, path: "/v1/shift-swaps", feature: "shiftSwap" },
  { method: apigw.HttpMethod.GET, path: "/v1/document-types" },
  { method: apigw.HttpMethod.POST, path: "/v1/document-types" },
  { method: apigw.HttpMethod.POST, path: "/v1/document-reminder-days" },
  { method: apigw.HttpMethod.GET, path: "/v1/documents/people" },
  { method: apigw.HttpMethod.GET, path: "/v1/documents" },
  { method: apigw.HttpMethod.GET, path: "/v1/documents/alerts" },
  { method: apigw.HttpMethod.POST, path: "/v1/documents/requests" },
  { method: apigw.HttpMethod.POST, path: "/v1/documents/{documentId}/versions" },
  { method: apigw.HttpMethod.POST, path: "/v1/document-versions/{versionId}/review" },
  { method: apigw.HttpMethod.GET, path: "/v1/document-versions/{versionId}/file" },
  { method: apigw.HttpMethod.GET, path: "/v1/billing-approvals" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/billing-approval" },
  { method: apigw.HttpMethod.GET, path: "/v1/visits/{visitId}/review" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/review-decision" },
  { method: apigw.HttpMethod.POST, path: "/v1/visit-review-decisions/{decisionId}/revoke" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/confirmation-requests" },
  { method: apigw.HttpMethod.GET, path: "/v1/visits/{visitId}/confirmation-requests" },
  { method: apigw.HttpMethod.POST, path: "/v1/visit-confirmation-requests/{requestId}/revoke" },
  { method: apigw.HttpMethod.POST, path: "/v1/visit-confirmation-requests/{requestId}/paper" },
  { method: apigw.HttpMethod.POST, path: "/v1/late-confirmations/{lateConfirmationId}/review" },
  { method: apigw.HttpMethod.GET, path: "/v1/late-confirmations/{lateConfirmationId}/evidence" },
  { method: apigw.HttpMethod.POST, path: "/v1/billing-approvals/{approvalId}/void" },
  { method: apigw.HttpMethod.GET, path: "/v1/public/care-portals/{token}", public: true },
  { method: apigw.HttpMethod.GET, path: "/v1/public/care-portals/{token}/requests", public: true },
  { method: apigw.HttpMethod.POST, path: "/v1/public/care-portals/{token}/requests", public: true },
  { method: apigw.HttpMethod.GET, path: "/v1/public/care-portals/{token}/requests/{requestId}", public: true },
  { method: apigw.HttpMethod.POST, path: "/v1/public/care-portals/{token}/requests/{requestId}/cancel", public: true },
  { method: apigw.HttpMethod.GET, path: "/v1/public/care-offers/{token}", public: true },
  { method: apigw.HttpMethod.POST, path: "/v1/public/care-offers/{token}/respond", public: true },
  { method: apigw.HttpMethod.POST, path: "/v1/public/care-offers/{token}/cancel-assignment", public: true },
  { method: apigw.HttpMethod.POST, path: "/v1/public/visit-confirmations/{token}/open", public: true },
  { method: apigw.HttpMethod.POST, path: "/v1/public/visit-confirmations/{token}/respond", public: true },
  { method: apigw.HttpMethod.GET, path: "/v1/care-requests" },
  { method: apigw.HttpMethod.GET, path: "/v1/care-requests/{requestId}/candidates" },
  { method: apigw.HttpMethod.GET, path: "/v1/care-requests/{requestId}/offers" },
  { method: apigw.HttpMethod.POST, path: "/v1/care-requests/{requestId}/offers" },
  { method: apigw.HttpMethod.POST, path: "/v1/care-requests/{requestId}/assign" },
  { method: apigw.HttpMethod.GET, path: "/v1/care-portals/clients" },
  { method: apigw.HttpMethod.POST, path: "/v1/care-portals" },
  { method: apigw.HttpMethod.POST, path: "/v1/care-portals/revoke" },
  { method: apigw.HttpMethod.GET, path: "/v1/care-alert-staff" },
  { method: apigw.HttpMethod.POST, path: "/v1/care-alert-staff" },
  { method: apigw.HttpMethod.GET, path: "/v1/care-notifications" },
  // 0109 (pending): cancel a document request, retire a document type, clear care-request alerts. OFF until the owner releases 0109.
  { method: apigw.HttpMethod.POST, path: "/v1/care-notifications/read", feature: "requestCleanup" },
  { method: apigw.HttpMethod.POST, path: "/v1/documents/{documentId}/cancel", feature: "requestCleanup" },
  { method: apigw.HttpMethod.POST, path: "/v1/document-types/{documentTypeId}/retire", feature: "requestCleanup" },
  // 0124 (pending): NFC / QR home labels, punches, sign now or later, exceptions, corrections and reports (docs/releases/2026-11-23-nfc-qr-visits). OFF in every environment until the owner releases 0120.
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/service-locations", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/service-locations", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/services/{serviceId}/location-rule", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/location-override", feature: "homeLabels" },
  { method: apigw.HttpMethod.GET, path: "/v1/shifts/{shiftId}/expected-locations", feature: "homeLabels" },
  { method: apigw.HttpMethod.GET, path: "/v1/verification-settings", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/verification-settings", feature: "homeLabels" },
  { method: apigw.HttpMethod.GET, path: "/v1/home-labels", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/home-labels", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/home-labels/assign", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/home-labels/resolve", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/home-labels/{labelId}/deactivate", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/home-labels/{labelId}/replace", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/home-labels/{labelId}/link", feature: "homeLabels" },
  { method: apigw.HttpMethod.GET, path: "/v1/home-labels/{labelId}/history", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/label-punch/preview", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/label-punch", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/visit-punch", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/visit-punch/unscheduled", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.GET, path: "/v1/utilisation", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.GET, path: "/v1/service-delivery", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.GET, path: "/v1/service-concurrent-care", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.GET, path: "/v1/concurrent-care", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.GET, path: "/v1/concurrent-care/hours", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.POST, path: "/v1/concurrent-care/commands", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.POST, path: "/v1/services/{serviceId}/concurrent-care", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.GET, path: "/v1/my-pickup-decisions", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.GET, path: "/v1/operational-overrides", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.POST, path: "/v1/operational-overrides/commands", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.GET, path: "/v1/care-reports", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.POST, path: "/v1/care-reports/commands", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/time-change", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.GET, path: "/v1/visits/{visitId}/time-changes", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.POST, path: "/v1/utilisation/settings", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.POST, path: "/v1/utilisation/plans", feature: "serviceDelivery" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/signature-session", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/sign", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/sign-later", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/signature-followup/owner", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/signature-followup/delivery", feature: "homeLabels" },
  { method: apigw.HttpMethod.GET, path: "/v1/visit-exceptions", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/visit-exceptions/{exceptionId}/resolve", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-actions/bulk-cancel" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-actions/archive" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-actions/restore" },
  { method: apigw.HttpMethod.POST, path: "/v1/authorizations/{authorizationId}/void" },
  { method: apigw.HttpMethod.POST, path: "/v1/authorizations/{authorizationId}/restore" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/closure-impact" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/close-service" },
  { method: apigw.HttpMethod.GET, path: "/v1/records-history" },
  { method: apigw.HttpMethod.POST, path: "/v1/visit-exceptions/bulk-resolve", feature: "homeLabels" },
  { method: apigw.HttpMethod.GET, path: "/v1/visit-exceptions/{exceptionId}/history", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/punch-corrections", feature: "homeLabels" },
  { method: apigw.HttpMethod.POST, path: "/v1/punch-corrections/{requestId}/decide", feature: "homeLabels" },
  { method: apigw.HttpMethod.GET, path: "/v1/verification-reports/{report}", feature: "homeLabels" },
  // 0125 (pending): the Authorization Worklist (read only). OFF until the owner releases 0125.
  { method: apigw.HttpMethod.GET, path: "/v1/authorization-worklist", feature: "authorizationWorklist" },
  // 0126 (pending): service address history (current / alternate / historical addresses, switch, delete a wrong entry). OFF until the owner releases 0126.
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/service-addresses", feature: "serviceAddresses" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/service-addresses/history", feature: "serviceAddresses" },
  { method: apigw.HttpMethod.POST, path: "/v1/service-locations/{serviceLocationId}/state", feature: "serviceAddresses" },
  { method: apigw.HttpMethod.POST, path: "/v1/service-locations/{serviceLocationId}/delete", feature: "serviceAddresses" },
  // 0127 (pending migration): Admin corrections to a caregiver's contact and sign-in. Behind features.caregiverSignIn, OFF in every environment until the owner turns it on.
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/signin-summary", feature: "caregiverSignIn" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/contact/clear", feature: "caregiverSignIn" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/invitation/change", feature: "caregiverSignIn" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/invitation/cancel", feature: "caregiverSignIn" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/signin-email/request", feature: "caregiverSignIn" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/signin-email/cancel", feature: "caregiverSignIn" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/app-access/remove", feature: "caregiverSignIn" },
  { method: apigw.HttpMethod.GET, path: "/v1/me/signin-email/{token}", feature: "caregiverSignIn" },
  { method: apigw.HttpMethod.POST, path: "/v1/me/signin-email/{token}/confirm", feature: "caregiverSignIn" },
  // 0128 (pending migration): Coverage Readiness. Behind features.coverageReadiness, OFF in every environment until the owner turns it on.
  { method: apigw.HttpMethod.GET, path: "/v1/coverage-readiness", feature: "coverageReadiness" },
  { method: apigw.HttpMethod.POST, path: "/v1/coverage-readiness/scan", feature: "coverageReadiness" },
  { method: apigw.HttpMethod.POST, path: "/v1/coverage-readiness/settings", feature: "coverageReadiness" },
  { method: apigw.HttpMethod.GET, path: "/v1/coverage-readiness/reports", feature: "coverageReadiness" },
  // 0131 (pending migration): explicit decisions for repeating-shift dates outside approved availability. Behind features.seriesDecisions, OFF in every environment until the owner turns it on.
  { method: apigw.HttpMethod.GET, path: "/v1/shift-series/decisions", feature: "seriesDecisions" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-series/{seriesId}/decisions", feature: "seriesDecisions" },
  // 0138 (pending migration): Approve or Reject a care request (one route, decision in the body). Behind features.careDecisions, OFF in every environment until the owner releases 0138.
  { method: apigw.HttpMethod.POST, path: "/v1/care-requests/{requestId}/decision", feature: "careDecisions" },
  // 0140 (pending migration): individual family / authorised-representative access (16 signed-in routes). Behind features.familyAccess, OFF in every environment until the owner releases 0140.
  { method: apigw.HttpMethod.GET, path: "/v1/family/me", feature: "familyAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/family/sticker", feature: "familyAccess" },
  { method: apigw.HttpMethod.GET, path: "/v1/family/clients/{clientId}/home", feature: "familyAccess" },
  { method: apigw.HttpMethod.GET, path: "/v1/family/clients/{clientId}/schedule", feature: "familyAccess" },
  { method: apigw.HttpMethod.GET, path: "/v1/family/clients/{clientId}/requests", feature: "familyAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/family/clients/{clientId}/requests/check", feature: "familyAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/family/clients/{clientId}/requests", feature: "familyAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/family/clients/{clientId}/requests/{requestId}/cancel", feature: "familyAccess" },
  { method: apigw.HttpMethod.GET, path: "/v1/family/clients/{clientId}/visits", feature: "familyAccess" },
  { method: apigw.HttpMethod.GET, path: "/v1/family/clients/{clientId}/notifications", feature: "familyAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/family/clients/{clientId}/notifications/read", feature: "familyAccess" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/family-access", feature: "familyAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/family-access", feature: "familyAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/family-access/{representativeId}/resend", feature: "familyAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/family-access/entitlements/{entitlementId}/hours", feature: "familyAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/family-access/entitlements/{entitlementId}/revoke", feature: "familyAccess" },
  // 0141 (pending migration): relationship and signing authority for a family member; with the later signing and reminder routes of this switch. Behind features.familySigning, OFF in every environment until the owner approves a TEST release.
  { method: apigw.HttpMethod.POST, path: "/v1/family-access/entitlements/{entitlementId}/details", feature: "familySigning" },
  { method: apigw.HttpMethod.GET, path: "/v1/family/clients/{clientId}/visits/{visitId}/signing", feature: "familySigning" },
  { method: apigw.HttpMethod.POST, path: "/v1/family/clients/{clientId}/visits/{visitId}/sign", feature: "familySigning" },
  { method: apigw.HttpMethod.GET, path: "/v1/family/clients/{clientId}/signature-summary", feature: "familySigning" },
  { method: apigw.HttpMethod.GET, path: "/v1/family-signing/settings", feature: "familySigning" },
  { method: apigw.HttpMethod.POST, path: "/v1/family-signing/settings", feature: "familySigning" },
  { method: apigw.HttpMethod.GET, path: "/v1/family-signing/unsigned", feature: "familySigning" },
  // 0157 (pending migration): the Owner/Management "Parent Portal" section: organization-wide read-only lists over existing family data. The preview needs no route: it is a parameter on the family GET routes above. Its OWN switch (features.parentPortalOffice, OFF everywhere): it must not widen the reviewed familyAccess / familySigning production release.
  { method: apigw.HttpMethod.GET, path: "/v1/family-office/parents", feature: "parentPortalOffice" },
  { method: apigw.HttpMethod.GET, path: "/v1/family-office/activity", feature: "parentPortalOffice" },
  { method: apigw.HttpMethod.GET, path: "/v1/family-office/responses", feature: "parentPortalOffice" },
  // 0144 (pending migration, R66): the signed-in person's own language preference (English or US Spanish). Behind features.language (OFF everywhere until released).
  { method: apigw.HttpMethod.GET, path: "/v1/me/language", feature: "language" },
  { method: apigw.HttpMethod.POST, path: "/v1/me/language", feature: "language" },
  // Signing-link email (needs notificationEmail + notifications so the API has an email function). OFF until the owner releases it.
  { method: apigw.HttpMethod.POST, path: "/v1/visits/{visitId}/signature-link-email", feature: "signatureEmail" },
  // 0171 (pending): who may view and edit which office. OFF unless features.officeAccess; needs migration 0171.
  { method: apigw.HttpMethod.GET, path: "/v1/office-access", feature: "officeAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/office-access/grants", feature: "officeAccess" },
  { method: apigw.HttpMethod.POST, path: "/v1/office-access/enforcement", feature: "officeAccess" },
  { method: apigw.HttpMethod.GET, path: "/v1/office-access/history", feature: "officeAccess" },
  { method: apigw.HttpMethod.GET, path: "/v1/offices", feature: "offices" },
  { method: apigw.HttpMethod.GET, path: "/v1/client-offices", feature: "offices" },
  { method: apigw.HttpMethod.POST, path: "/v1/offices", feature: "offices" },
  { method: apigw.HttpMethod.POST, path: "/v1/offices/{officeId}/rename", feature: "offices" },
  { method: apigw.HttpMethod.POST, path: "/v1/offices/{officeId}/retire", feature: "offices" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/office", feature: "offices" },
  { method: apigw.HttpMethod.POST, path: "/v1/offices/{officeId}/update", feature: "officeAssignments" },
  { method: apigw.HttpMethod.POST, path: "/v1/offices/{officeId}/reactivate", feature: "officeAssignments" },
  { method: apigw.HttpMethod.GET, path: "/v1/people-facets", feature: "officeAssignments" },
  { method: apigw.HttpMethod.GET, path: "/v1/assignment-history", feature: "assignmentHistory" },
  // Release Train 2 (0113): cover-shift notifications and the notification centre. OFF unless features.notifications.
  // Release Train 2 (0114): each office's look for invitation emails. OFF unless features.invitationBranding.
  // Release Train 2 (0115): bulk import history and rollback. OFF unless features.importRollback.
  { method: apigw.HttpMethod.GET, path: "/v1/imports", feature: "importRollback" },
  { method: apigw.HttpMethod.POST, path: "/v1/imports/{batchId}/rollback", feature: "importRollback" },
  // Release Train 2 (0117): automatic texting for open shifts (mock sender only). OFF unless features.openShiftSms (which also needs features.notifications).
  { method: apigw.HttpMethod.GET, path: "/v1/sms-settings", feature: "openShiftSms" },
  { method: apigw.HttpMethod.POST, path: "/v1/sms-settings", feature: "openShiftSms" },
  { method: apigw.HttpMethod.GET, path: "/v1/my-sms", feature: "openShiftSms" },
  { method: apigw.HttpMethod.POST, path: "/v1/my-sms", feature: "openShiftSms" },
  { method: apigw.HttpMethod.GET, path: "/v1/sms-oncall", feature: "openShiftSms" },
  { method: apigw.HttpMethod.POST, path: "/v1/sms-oncall", feature: "openShiftSms" },
  { method: apigw.HttpMethod.GET, path: "/v1/sms-history", feature: "openShiftSms" },
  // 0123: an administrator lifts one CPR/TB document readiness block for one caregiver and one exact issue, with a reason (and can revoke it). OFF unless features.readinessOverrides (needs migration 0123).
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/readiness-override", feature: "readinessOverrides" },
  { method: apigw.HttpMethod.POST, path: "/v1/readiness-overrides/{overrideId}/revoke", feature: "readinessOverrides" },
  { method: apigw.HttpMethod.GET, path: "/v1/readiness-overrides", feature: "readinessOverrides" },
  // Release Train 2 (0118): the client's service address, county and coordinating office together. OFF unless features.serviceLocation (needs the offices and county switches).
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/service-location", feature: "serviceLocation" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/service-location", feature: "serviceLocation" },
  // Release Train 2: operations readiness in one call (composes existing functions; no migration). OFF unless features.operationsReadiness.
  { method: apigw.HttpMethod.GET, path: "/v1/operations-readiness", feature: "operationsReadiness" },
  { method: apigw.HttpMethod.GET, path: "/v1/office-branding", feature: "invitationBranding" },
  { method: apigw.HttpMethod.POST, path: "/v1/offices/{officeId}/branding", feature: "invitationBranding" },
  { method: apigw.HttpMethod.GET, path: "/v1/notification-center", feature: "notifications" },
  { method: apigw.HttpMethod.POST, path: "/v1/notification-center/mark", feature: "notifications" },
  { method: apigw.HttpMethod.GET, path: "/v1/notification-preferences", feature: "notifications" },
  { method: apigw.HttpMethod.POST, path: "/v1/notification-preferences", feature: "notifications" },
  { method: apigw.HttpMethod.GET, path: "/v1/cover-notification-settings", feature: "notifications" },
  { method: apigw.HttpMethod.GET, path: "/v1/cover-office-audiences", feature: "notifications" },
  { method: apigw.HttpMethod.POST, path: "/v1/offices/{officeId}/cover-audience", feature: "notifications" },
  { method: apigw.HttpMethod.POST, path: "/v1/cover-notification-settings", feature: "notifications" },
  { method: apigw.HttpMethod.POST, path: "/v1/shifts/{shiftId}/notify-cover", feature: "notifications" },
  { method: apigw.HttpMethod.GET, path: "/v1/cover-notification-history", feature: "notifications" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/offices", feature: "officeAssignments" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/offices", feature: "officeAssignments" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/service-county", feature: "officeAssignments" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/service-counties", feature: "officeAssignments" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/color", feature: "officeAssignments" },
  // 0173: the Owner's one-shift exception. OFF unless features.shiftExceptions (needs migration 0173).
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/shift-exceptions", feature: "shiftExceptions" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/shift-exceptions", feature: "shiftExceptions" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-exceptions/{exceptionId}/revoke", feature: "shiftExceptions" },
  // 0176: the Owner override inside the shift save. Same switch, so the screen gets the whole control or none of it (needs migration 0176).
  { method: apigw.HttpMethod.GET, path: "/v1/shift-override", feature: "shiftExceptions" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-override/preview", feature: "shiftExceptions" },
  { method: apigw.HttpMethod.POST, path: "/v1/shift-override", feature: "shiftExceptions" },
  // 0172: travel preference, main office, services per office, receipt details. OFF unless features.officeProfile (needs migration 0172).
  { method: apigw.HttpMethod.GET, path: "/v1/office-profile", feature: "officeProfile" },
  { method: apigw.HttpMethod.POST, path: "/v1/office-profile", feature: "officeProfile" },
  { method: apigw.HttpMethod.POST, path: "/v1/services/{serviceId}/offices", feature: "officeProfile" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/travel-preference", feature: "officeProfile" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/travel-preference", feature: "officeProfile" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/cpr-tb/receipts", feature: "officeProfile" },
  { method: apigw.HttpMethod.GET, path: "/v1/availability/me" },
  { method: apigw.HttpMethod.POST, path: "/v1/availability/me" },
  { method: apigw.HttpMethod.GET, path: "/v1/care-opportunities" },
  { method: apigw.HttpMethod.POST, path: "/v1/care-opportunities/{offerId}/respond" },
  // Caregiver-readiness release (0039-0043)
  { method: apigw.HttpMethod.GET, path: "/v1/availability" },
  { method: apigw.HttpMethod.POST, path: "/v1/availability/requests" },
  { method: apigw.HttpMethod.GET, path: "/v1/availability/requests" },
  { method: apigw.HttpMethod.GET, path: "/v1/availability/requests/{requestId}" },
  { method: apigw.HttpMethod.POST, path: "/v1/availability/requests/{requestId}/withdraw" },
  { method: apigw.HttpMethod.POST, path: "/v1/availability/requests/{requestId}/review" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/availability" },
  { method: apigw.HttpMethod.POST, path: "/v1/availability/overrides" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregiver-services" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregiver-services" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregiver-services/{approvalId}/revoke" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregiver-services/review" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregiver-services/bulk-approve" },
  { method: apigw.HttpMethod.GET, path: "/v1/readiness/flags" },
  { method: apigw.HttpMethod.GET, path: "/v1/document-requirements" },
  { method: apigw.HttpMethod.POST, path: "/v1/document-requirements/type" },
  { method: apigw.HttpMethod.POST, path: "/v1/document-requirements/policy" },
  { method: apigw.HttpMethod.GET, path: "/v1/document-readiness" },
  { method: apigw.HttpMethod.GET, path: "/v1/document-readiness/all" },
  { method: apigw.HttpMethod.GET, path: "/v1/readiness" },
  { method: apigw.HttpMethod.POST, path: "/v1/readiness/activate" },
  { method: apigw.HttpMethod.POST, path: "/v1/readiness/service-checks" },
  { method: apigw.HttpMethod.POST, path: "/v1/readiness/evaluate" },
  { method: apigw.HttpMethod.POST, path: "/v1/matching/candidates" },
  { method: apigw.HttpMethod.GET, path: "/v1/care-requests/{requestId}/matches" },
  { method: apigw.HttpMethod.GET, path: "/v1/experience-tags" },
  { method: apigw.HttpMethod.POST, path: "/v1/experience-tags" },
  { method: apigw.HttpMethod.GET, path: "/v1/experience/me" },
  { method: apigw.HttpMethod.POST, path: "/v1/experience/me" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/experience" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/experience/review" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/experience-requirements" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/experience-requirements" },
  { method: apigw.HttpMethod.POST, path: "/v1/caregivers/{caregiverRecordId}/zip" },
  { method: apigw.HttpMethod.POST, path: "/v1/clients/{clientId}/zip" },
  { method: apigw.HttpMethod.GET, path: "/v1/location-data" },
  { method: apigw.HttpMethod.GET, path: "/v1/caregivers/{caregiverRecordId}/zip" },
  { method: apigw.HttpMethod.GET, path: "/v1/clients/{clientId}/zip" },
];

/** Fails synthesis if a route is public without being on the exact approved list. */
export function assertPublicRoutesApproved(routes: ReadonlyArray<{ method: string; path: string; public?: boolean }>): void {
  const declared = routes.filter((r) => r.public).map((r) => `${r.method} ${r.path}`).sort();
  const approved = [...APPROVED_PUBLIC_ROUTE_KEYS].sort();
  if (JSON.stringify(declared) !== JSON.stringify(approved)) {
    throw new Error(`Public API routes must exactly match lib/public-routes.ts. Declared: ${declared.join(", ")}`);
  }
}

/**
 * Environment-variable contract for the Phase 4 handler. Identifiers only:
 * no secret values, no PHI. Credentials AND the database name are read at
 * runtime from the app secret (JSON keys username/password/dbname) by ARN:
 * RDS metadata has no application database name (DBName is null). See the
 * egress note in docs/aws/PHASE_1_CDK_ARCHITECTURE.md.
 */
export const LAMBDA_ENVIRONMENT_KEYS = [
  "OGEVIA_ENV",
  "DB_HOST",
  "DB_PORT",
  "DB_SECRET_ARN",
  "EVIDENCE_BUCKET",
  "EVIDENCE_KEY_ARN",
  "COGNITO_USER_POOL_ID",
  "COGNITO_APP_CLIENT_ID",
  "LOG_LEVEL",
  "DB_NAME",
  "DB_SET_ROLE",
  "NODE_EXTRA_CA_CERTS",
  "IDENTITY_FUNCTION_NAME",
] as const;

/** Set ONLY when the API trusts a dedicated pool (production): the pilot pool(s) the Lambda must refuse at cold start. */
export const FORBIDDEN_POOLS_ENVIRONMENT_KEY = "OGEVIA_FORBIDDEN_POOL_IDS";


/**
 * B. NEW FUTURE INFRASTRUCTURE - FUTURE/PLANNED (Phase 4).
 *
 *   Cognito (existing pool, referenced) -> HTTP API (JWT authorizer)
 *     -> Lambda (existing private subnets, existing AppSecurityGroup)
 *       -> RDS PostgreSQL (existing, CloudFormation-owned, referenced)
 *       -> S3/KMS evidence storage (EvidenceStorageStack)
 *       -> Secrets Manager (existing app DB secret, referenced)
 *
 * The Lambda reuses the existing `ogevia-prod-data-layer` AppSecurityGroup,
 * which the RDS security group already admits on 5432, so no security-group
 * rule is created or changed. NOT DEPLOYED.
 */
export class ServiceVerificationApiStack extends Stack {
  public readonly handler: lambda.Function;
  public readonly identityHandler: lambda.Function;
  public readonly identityLogGroup: logs.LogGroup;
  public readonly api: apigw.HttpApi;
  public readonly handlerLogGroup: logs.LogGroup;
  public readonly accessLogGroup: logs.LogGroup;

  constructor(
    scope: Construct,
    id: string,
    props: ServiceVerificationApiStackProps,
  ) {
    super(scope, id, {
      ...props,
      terminationProtection: props.config.terminationProtection,
    });
    const { config } = props;
    if (config.features.openShiftSms && !config.features.notifications) throw new Error("features.openShiftSms needs features.notifications (texting uses the open-shift alert run)");
    let qrKey: CfnParameter | undefined;
    const baseline = config.liveProductionBaseline;
    if (baseline) {
      if (config.envName !== "prd" || config.database.purpose !== "production") throw new Error("liveProductionBaseline is production-only");
      // No default on purpose: a deploy must reuse the key already on the live stack, never replace it with an empty one.
      qrKey = new CfnParameter(this, baseline.qrKeyParameter, { type: "String", noEcho: true, description: "Stable per-environment AES-256 key for client QR reprints." });
    }
    if (config.features.liveTestRepairs) {
      if (config.envName !== "prod" || config.database.purpose !== "test-slice") throw new Error("Accepted live repair routes are TEST-only");
      // Retain the existing live parameters and use previous values on deployment.
      // These artifact parameters become unused when CDK manages the new code asset.
      new CfnParameter(this, "RepairCodeBucket", { type: "String" });
      new CfnParameter(this, "RepairCodeKey", { type: "String" });
      const rawSpec = this.node.tryGetContext("liveQrParameterSpec") as unknown;
      const spec = (typeof rawSpec === "string" ? JSON.parse(rawSpec) : rawSpec) as Record<string, unknown> | undefined;
      const allowed = new Set(["Type", "NoEcho", "Default", "Description", "AllowedPattern", "AllowedValues", "MinLength", "MaxLength", "ConstraintDescription"]);
      if (spec && (spec.Type !== "String" || spec.NoEcho !== true || Object.keys(spec).some((k) => !allowed.has(k)) || (spec.Default !== undefined && spec.Default !== ""))) throw new Error("QR parameter metadata must be NoEcho String without an embedded key");
      qrKey = new CfnParameter(this, "ClientQrEncryptionKey", spec ? {
        type: "String", noEcho: true,
        ...(spec.Default !== undefined ? { default: "" } : {}),
        description: spec.Description as string | undefined,
        allowedPattern: spec.AllowedPattern as string | undefined,
        allowedValues: spec.AllowedValues as string[] | undefined,
        minLength: spec.MinLength as number | undefined,
        maxLength: spec.MaxLength as number | undefined,
        constraintDescription: spec.ConstraintDescription as string | undefined,
      } : { type: "String", noEcho: true, default: "", allowedPattern: "(?:[0-9a-fA-F]{64})?", description: "Stable per-environment AES-256 key for client QR reprints." });
    }
    const evidenceBucketName = signatureBucketName(config);
    const signatureObjectsArn = `arn:aws:s3:::${evidenceBucketName}/${SIGNATURE_OBJECT_KEY_PATTERN}`;
    const documentObjectsArn = `arn:aws:s3:::${evidenceBucketName}/${DOCUMENT_OBJECT_KEY_PATTERN}`;
    const clientDocumentObjectsArn = `arn:aws:s3:::${evidenceBucketName}/${CLIENT_DOCUMENT_OBJECT_KEY_PATTERN}`;
    const logoObjectsArn = `arn:aws:s3:::${evidenceBucketName}/${LOGO_OBJECT_KEY_PATTERN}`;
    assertVerified(config.auth, "API auth contract");
    assertDatabaseConfig(config);
    const existing = new ExistingFoundation(this, "Existing", config.existing);
    // The pool and clients this API trusts: a dedicated pool when given, otherwise the shared pool plus the legacy client.
    const trustedUserPoolId = props.authority?.userPoolId ?? existing.userPool.userPoolId;
    const trustedUserPoolArn = props.authority?.userPoolArn ?? `arn:aws:cognito-idp:${config.region}:${config.account}:userpool/${existing.userPool.userPoolId}`;
    const trustedClientIds = props.authority ? props.authority.appClientIds : [config.auth.appClientId, ...(props.extraAppClientIds ?? [])];
    if ((config.database.purpose === "production" || config.database.isolatedTest) && !props.appDatabaseSecret) {
      throw new Error("Production API requires its dedicated database secret; it never falls back to the test slice's");
    }
    const appDatabaseSecret = props.appDatabaseSecret ?? existing.appDatabaseSecret;
    if (config.database.isolatedTest) {
      // Imported groups are immutable; this explicit, reviewable rule belongs to the TEST API stack.
      new ec2.CfnSecurityGroupIngress(this, "IsolatedTestDatabaseIngress", {
        groupId: config.existing.securityGroups.prodRds,
        sourceSecurityGroupId: config.existing.securityGroups.prodApp,
        ipProtocol: "tcp", fromPort: 5432, toPort: 5432,
        description: "TEST API access to the isolated TEST database only",
      });
    }


    this.handlerLogGroup = new logs.LogGroup(this, "HandlerLogGroup", {
      retention: config.logRetention,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    this.accessLogGroup = new logs.LogGroup(this, "ApiAccessLogGroup", {
      retention: config.logRetention,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // Explicit role instead of the AWS managed Lambda policies, which grant
    // logs:* and ENI actions on "*". Only the ENI actions below must stay on
    // "*": EC2 does not support resource-level permissions for the describe
    // call Lambda's VPC attachment depends on.
    const role = new iam.Role(this, "HandlerRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Ogevia Service Verification API handler (least privilege)",
    });
    // Customer-managed (not inline) policy: reviewable and attachable on its own.
    const policy = new iam.ManagedPolicy(this, "HandlerPolicy", {
      description: "Ogevia Service Verification API handler permissions",
      roles: [role],
    });
    policy.addStatements(
      new iam.PolicyStatement({
        sid: "WriteOwnLogGroup",
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [this.handlerLogGroup.logGroupArn],
      }),
    );
    policy.addStatements(
      new iam.PolicyStatement({
        sid: "VpcNetworkInterfaces",
        actions: [
          "ec2:CreateNetworkInterface",
          "ec2:DescribeNetworkInterfaces",
          "ec2:DeleteNetworkInterface",
          "ec2:AssignPrivateIpAddresses",
          "ec2:UnassignPrivateIpAddresses",
        ],
        resources: ["*"],
      }),
    );
    policy.addStatements(
      new iam.PolicyStatement({
        sid: "ReadAppDatabaseSecret",
        actions: ["secretsmanager:GetSecretValue"],
        resources: [appDatabaseSecret.secretArn],
      }),
    );
    policy.addStatements(
      new iam.PolicyStatement({
        sid: "SignatureObjects",
        actions: ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion"],
        // Only the documented key shape {org_uuid}/{visit_uuid}/client-signature.png.
        resources: [signatureObjectsArn],
      }),
    );
    policy.addStatements(
      new iam.PolicyStatement({
        sid: "StaffDocumentObjects",
        actions: ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion"],
        // Only {org_uuid}/documents/{document_uuid}/{version_uuid} (0021).
        resources: [documentObjectsArn],
      }),
    );
    policy.addStatements(
      new iam.PolicyStatement({
        sid: "ClientDocumentObjects",
        actions: ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion"],
        // Only {org_uuid}/client-documents/{document_uuid}/{version_uuid} (0074).
        resources: [clientDocumentObjectsArn],
      }),
    );
    policy.addStatements(
      new iam.PolicyStatement({
        sid: "AgencyLogoObjects",
        actions: ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion"],
        // Only {org_uuid}/branding/logo/{logo_uuid} (0020).
        resources: [logoObjectsArn],
      }),
    );
    policy.addStatements(
      new iam.PolicyStatement({
        sid: "EvidenceKeyForSignatureObjects",
        actions: ["kms:Decrypt", "kms:GenerateDataKey"],
        resources: [props.evidenceKey.keyArn],
        conditions: {
          StringEquals: {
            "kms:ViaService": `s3.${config.region}.amazonaws.com`,
          },
        },
      }),
    );

    // Caregiver invitations (0025). OUTSIDE the VPC: the pool has a managed-login
    // domain, so Cognito PrivateLink cannot be used and the private API Lambda has
    // no route to Cognito. This function can only create a user and resend the
    // invitation email on the one pool; it has no database, S3 or KMS access and
    // never handles a password (Cognito generates and emails it).
    this.identityLogGroup = new logs.LogGroup(this, "IdentityLogGroup", {
      retention: config.logRetention,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const identityRole = new iam.Role(this, "IdentityRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Ogevia identity function (Cognito create/resend, and switch a sign-in off or on)",
    });
    const identityPolicy = new iam.ManagedPolicy(this, "IdentityPolicy", {
      // Description is immutable in CloudFormation (changing it would REPLACE the policy), so it keeps its original wording.
      description: "Ogevia identity function: own logs + AdminCreateUser/AdminGetUser on the one user pool",
      roles: [identityRole],
    });
    identityPolicy.addStatements(
      new iam.PolicyStatement({
        sid: "WriteOwnLogGroup",
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [this.identityLogGroup.logGroupArn],
      }),
      new iam.PolicyStatement({
        sid: "CreateCaregiverSignIns",
        actions: ["cognito-idp:AdminCreateUser", "cognito-idp:AdminGetUser"],
        resources: [trustedUserPoolArn],
      }),
      // 0048: an Admin can switch a person's sign-in off and on. These two actions cannot read or set a password, change an email,
      // assign a group, or delete anyone. The same one pool ARN; the database decides who may ask and for whom.
      new iam.PolicyStatement({
        sid: "SwitchSignInsOnOff",
        actions: ["cognito-idp:AdminDisableUser", "cognito-idp:AdminEnableUser"],
        resources: [trustedUserPoolArn],
      }),
    );
    // 0127: present ONLY when features.caregiverSignIn is on, so every other environment keeps exactly the four Cognito actions it has today. AdminDeleteUser is only ever sent for a sign-in
    // still waiting for its first password (the function checks AdminGetUser first and refuses anything else); AdminUpdateUserAttributes only sets a verified email and the person's language (the standard locale attribute). It still cannot read
    // or set a password or assign a group. The same one pool ARN.
    if (config.features.caregiverSignIn) {
      identityPolicy.addStatements(new iam.PolicyStatement({
        sid: "ReplaceUnusedInvitationsAndVerifiedEmails",
        actions: ["cognito-idp:AdminDeleteUser", "cognito-idp:AdminUpdateUserAttributes"],
        resources: [trustedUserPoolArn],
      }));
    }
    this.identityHandler = new nodejs.NodejsFunction(this, "IdentityHandler", {
      functionName: identityFunctionName(config),
      description: "Ogevia identity: Cognito create/get/disable/enable of sign-ins on one pool",
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      entry: IDENTITY_HANDLER_ENTRY,
      handler: "handler",
      projectRoot: REPO_ROOT,
      depsLockFilePath: resolve(REPO_ROOT, "pnpm-lock.yaml"),
      bundling: { format: nodejs.OutputFormat.CJS, target: "node22", minify: true, sourceMap: false, forceDockerBundling: false },
      memorySize: 256,
      timeout: Duration.seconds(8),
      role: identityRole,
      logGroup: this.identityLogGroup,
      environment: { COGNITO_USER_POOL_ID: trustedUserPoolId },
    });
    this.identityHandler.node.addDependency(identityPolicy);
    // Scoped to this one function; the API handler is still checked by the rule.
    Validations.of(this.identityHandler).acknowledge({
      id: "HIPAA.Security-LambdaInsideVPC",
      reason:
        "Deliberately outside the VPC: Cognito PrivateLink cannot serve a pool with a managed-login domain and NAT is deferred. The function has no database, S3, KMS or secret access; it only calls AdminCreateUser/AdminGetUser on the one pool and never handles a password.",
    });
    policy.addStatements(
      new iam.PolicyStatement({
        sid: "InvokeIdentityAdmin",
        actions: ["lambda:InvokeFunction"],
        resources: [this.identityHandler.functionArn],
      }),
    );

    // Release Train 2: notification email (OFF unless the environment sets features.notifications AND notificationEmail). OUTSIDE the VPC for the same reason as the
    // identity function; no database, S3, KMS or secret access. Its role may call ses:SendEmail only on the one verified identity (and its configuration set).
    const notificationEmail = notificationEmailOf(config);
    let emailHandler: lambda.Function | undefined;
    const bounceHandling = notificationEmail?.bounceHandling === true;
    const configSetName = bounceHandling ? emailConfigurationSetName(config) : notificationEmail?.configurationSet;
    const configSetArn = bounceHandling ? `arn:aws:ses:${config.region}:${config.account}:configuration-set/${configSetName}` : notificationEmail?.configurationSetArn;
    let emailEventsTopic: snsLib.Topic | undefined;
    if (notificationEmail) {
      const emailLogGroup = new logs.LogGroup(this, "EmailLogGroup", { retention: config.logRetention, removalPolicy: RemovalPolicy.RETAIN });
      const emailRole = new iam.Role(this, "EmailRole", { assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"), description: "Ogevia notification email function (SES send on one identity)" });
      const emailPolicy = new iam.ManagedPolicy(this, "EmailPolicy", { description: "Ogevia notification email: own logs + ses:SendEmail on the one identity", roles: [emailRole] });
      emailPolicy.addStatements(
        new iam.PolicyStatement({ sid: "WriteOwnLogGroup", actions: ["logs:CreateLogStream", "logs:PutLogEvents"], resources: [emailLogGroup.logGroupArn] }),
        new iam.PolicyStatement({ sid: "SendFromOneIdentity", actions: ["ses:SendEmail"], resources: [notificationEmail.sesIdentityArn, ...(notificationEmail.recipientIdentityArns ?? []), ...(configSetArn ? [configSetArn] : [])] }),
      );
      emailHandler = new nodejs.NodejsFunction(this, "EmailHandler", {
        functionName: emailFunctionName(config),
        description: "Ogevia notification email: sends one cover-shift message through SES",
        runtime: lambda.Runtime.NODEJS_24_X,
        architecture: lambda.Architecture.ARM_64,
        entry: EMAIL_HANDLER_ENTRY,
        handler: "handler",
        projectRoot: REPO_ROOT,
        depsLockFilePath: resolve(REPO_ROOT, "pnpm-lock.yaml"),
        bundling: { format: nodejs.OutputFormat.CJS, target: "node22", minify: true, sourceMap: false, forceDockerBundling: false },
        memorySize: 256,
        timeout: Duration.seconds(10),
        role: emailRole,
        logGroup: emailLogGroup,
        environment: { SES_FROM: notificationEmail.from, ...(notificationEmail.replyTo ? { SES_REPLY_TO: notificationEmail.replyTo } : {}), ...(configSetName ? { SES_CONFIGURATION_SET: configSetName } : {}), ...(notificationEmail.allowedRecipients ? { SES_ALLOWED_RECIPIENTS: notificationEmail.allowedRecipients.join(",") } : {}) },
      });
      emailHandler.node.addDependency(emailPolicy);
      Validations.of(emailHandler).acknowledge({
        id: "HIPAA.Security-LambdaInsideVPC",
        reason: "Deliberately outside the VPC: the API Lambda has no internet route and NAT is deferred. The function has no database, S3, KMS or secret access; it only calls ses:SendEmail on one verified identity and logs outcome codes, never an address or a body.",
      });
      policy.addStatements(new iam.PolicyStatement({ sid: "InvokeNotificationEmail", actions: ["lambda:InvokeFunction"], resources: [emailHandler.functionArn] }));
    }

    // 0134: bounce and complaint handling. SES -> SNS (customer-managed key) -> the API handler, which records the event in the database. Only when notificationEmail.bounceHandling is true.
    if (notificationEmail && bounceHandling) {
      const eventsKey = new kmsLib.Key(this, "EmailEventsKey", { alias: `alias/ogevia/${config.envName}/email-events`, description: `Ogevia ${config.envName} - encrypts SES bounce and complaint events`, enableKeyRotation: true, removalPolicy: RemovalPolicy.RETAIN });
      eventsKey.addToResourcePolicy(new iam.PolicyStatement({ sid: "SesPublishesEvents", principals: [new iam.ServicePrincipal("ses.amazonaws.com")], actions: ["kms:GenerateDataKey*", "kms:Decrypt"], resources: ["*"], conditions: { StringEquals: { "aws:SourceAccount": config.account }, ArnLike: { "aws:SourceArn": `arn:aws:ses:${config.region}:${config.account}:configuration-set/${configSetName}` } } }));
      emailEventsTopic = new snsLib.Topic(this, "EmailEventsTopic", { topicName: `Ogevia-${config.envName}-EmailEvents`, masterKey: eventsKey, enforceSSL: true });
      emailEventsTopic.addToResourcePolicy(new iam.PolicyStatement({ sid: "SesPublishesEvents", principals: [new iam.ServicePrincipal("ses.amazonaws.com")], actions: ["sns:Publish"], resources: [emailEventsTopic.topicArn], conditions: { StringEquals: { "aws:SourceAccount": config.account }, ArnLike: { "aws:SourceArn": `arn:aws:ses:${config.region}:${config.account}:configuration-set/${configSetName}` } } }));
      const configSet = new sesLib.CfnConfigurationSet(this, "EmailConfigurationSet", { name: configSetName! });
      const destination = new sesLib.CfnConfigurationSetEventDestination(this, "EmailEventDestination", { configurationSetName: configSetName!, eventDestination: { name: "bounces-complaints", enabled: true, matchingEventTypes: ["bounce", "complaint", "reject"], snsDestination: { topicArn: emailEventsTopic.topicArn } } });
      destination.addDependency(configSet);
      // Account-level reputation: AWS reviews an account near 5% bounce and 0.1% complaint rates.
      // Optional: the alarms notify one confirmed email address. The topic carries metric names and thresholds only (CloudWatch cannot publish to the AWS-managed SNS key, so it is not KMS-encrypted).
      let alarmAction: cwActions.SnsAction | undefined;
      if (notificationEmail.alarmEmail) {
        const alarmTopic = new snsLib.Topic(this, "SesAlarmTopic", { topicName: `Ogevia-${config.envName}-SesAlarms`, displayName: `Ogevia ${config.envName} SES alarms`, enforceSSL: true });
        Validations.of(alarmTopic).acknowledge({ id: "HIPAA.Security-SNSEncryptedKMS", reason: "SES reputation alarm messages carry a metric name and threshold only, never PHI or a recipient. CloudWatch cannot publish to a topic that uses the AWS-managed SNS key." });
        // A CloudFormation topic policy REPLACES the topic's default policy, and CDK adds no CloudWatch statement for a same-account alarm: without this allow, CloudWatch would be refused and no alarm email would ever arrive.
        alarmTopic.addToResourcePolicy(new iam.PolicyStatement({ sid: "CloudWatchSesAlarmsPublish", principals: [new iam.ServicePrincipal("cloudwatch.amazonaws.com")], actions: ["sns:Publish"], resources: [alarmTopic.topicArn], conditions: { StringEquals: { "aws:SourceAccount": config.account }, ArnLike: { "aws:SourceArn": `arn:aws:cloudwatch:${config.region}:${config.account}:alarm:Ogevia-${config.envName}-Ses-*` } } }));
        new snsLib.Subscription(this, "SesAlarmEmail", { topic: alarmTopic, protocol: snsLib.SubscriptionProtocol.EMAIL, endpoint: notificationEmail.alarmEmail.trim().toLowerCase() });
        alarmAction = new cwActions.SnsAction(alarmTopic);
      }
      for (const [id, metric, threshold] of [["BounceRate", "Reputation.BounceRate", 0.04], ["ComplaintRate", "Reputation.ComplaintRate", 0.0008]] as const) {
        const alarm = new cloudwatch.Alarm(this, `Ses${id}Alarm`, { alarmName: `Ogevia-${config.envName}-Ses-${id}`, alarmDescription: `SES ${metric} is high; AWS may pause sending. Metric and threshold only; no recipient is named.`, metric: new cloudwatch.Metric({ namespace: "AWS/SES", metricName: metric, statistic: "Maximum", period: Duration.hours(1) }), threshold, evaluationPeriods: 1, comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING });
        if (alarmAction) { alarm.addAlarmAction(alarmAction); alarm.addOkAction(alarmAction); }
      }
    }

    this.handler = new nodejs.NodejsFunction(this, "Handler", {
      description: "Ogevia Service Verification API",
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      entry: HANDLER_ENTRY,
      handler: "handler",
      projectRoot: REPO_ROOT,
      depsLockFilePath: resolve(REPO_ROOT, "pnpm-lock.yaml"),
      bundling: {
        format: nodejs.OutputFormat.CJS,
        target: "node22",
        minify: true,
        sourceMap: false,
        // Bundle the AWS SDK too (pinned, reproducible); pg-native is optional and unused.
        externalModules: ["pg-native"],
        forceDockerBundling: false,
      },
      memorySize: 512,
      timeout: Duration.seconds(10),
      role,
      logGroup: this.handlerLogGroup,
      vpc: existing.vpc,
      vpcSubnets: { subnets: existing.vpc.privateSubnets },
      securityGroups: [existing.prodAppSecurityGroup],
      allowPublicSubnet: false,
      environment: {
        OGEVIA_ENV: config.envName,
        ...(qrKey ? { OGEVIA_QR_ENCRYPTION_KEY: qrKey.valueAsString } : {}),
        DB_HOST: existing.prodDatabase.dbInstanceEndpointAddress,
        DB_PORT: existing.prodDatabase.dbInstanceEndpointPort,
        DB_SECRET_ARN: appDatabaseSecret.secretArn,
        EVIDENCE_BUCKET: evidenceBucketName,
        EVIDENCE_KEY_ARN: props.evidenceKey.keyArn,
        COGNITO_USER_POOL_ID: trustedUserPoolId,
        COGNITO_APP_CLIENT_ID: trustedClientIds.join(","),
        // Fail-closed at cold start (apps/sv-api/src/config.ts): production refuses to run on the shared pilot pool.
        ...(props.authority ? { [FORBIDDEN_POOLS_ENVIRONMENT_KEY]: props.authority.forbiddenUserPoolIds.join(",") } : {}),
        LOG_LEVEL: "info",
        // The ONLY source of the database name (config.database.name): ogevia_sv_test
        // for env=prod, ogevia_prd for env=prd. Never set by hand outside CDK.
        DB_NAME: config.database.name,
        // The secret's login user is granted ogevia_app; every request also
        // SET LOCAL ROLEs to it (no table privileges, EXECUTE on ogevia_api only).
        DB_SET_ROLE: "ogevia_app",
        // Lambda Node.js 20+: adds the Amazon RDS CA bundle for verified TLS.
        NODE_EXTRA_CA_CERTS: "/var/runtime/ca-cert.pem",
        IDENTITY_FUNCTION_NAME: identityFunctionName(config),
        ...(config.features.invitationBranding && config.auth.invitationEmail ? { INVITATION_BRANDING: "on" } : {}),
        ...(config.features.notifications ? { COVER_ALERT_ADDRESS_RULES: "on" } : {}),
        ...(config.features.openShiftSms ? { SMS_MODE: "mock" } : {}),
        ...(config.features.serviceDelivery ? { SERVICE_DELIVERY_ACCESS: config.features.serviceDeliveryAccess ?? "owner" } : {}),   // who may use the serviceDelivery routes: the owner pilot unless the full release is chosen
        ...(config.features.serviceLocation ? { SERVICE_LOCATION: "on" } : {}),   // the mock sender only: nothing is ever sent
        ...(notificationEmail ? { EMAIL_FUNCTION_NAME: emailFunctionName(config), APP_ORIGIN: customOriginsFor(config)[0] ?? "https://app.invalid" } : {}),
        ...(emailEventsTopic ? { EMAIL_EVENTS_TOPIC_ARN: emailEventsTopic.topicArn } : {}),
      },
    });

    // Lambda validates at CREATE time that its execution role can manage VPC
    // ENIs. Those actions live in HandlerPolicy (a separate managed policy
    // attached to the role), so the function must not be created until the
    // policy exists and is attached. Without this, CloudFormation creates them
    // in parallel and the create fails ("...does not have permissions to call
    // CreateNetworkInterface on EC2"), as seen on the first test-slice deploy.
    this.handler.node.addDependency(policy);
    if (emailEventsTopic) emailEventsTopic.addSubscription(new snsSubs.LambdaSubscription(this.handler));
    const rawTags = this.node.tryGetContext("liveTestHandlerTags") as unknown;
    const liveTags = typeof rawTags === "string" ? JSON.parse(rawTags) : rawTags;
    if (liveTags !== undefined) {
      if (!config.features.liveTestRepairs || !Array.isArray(liveTags) || !liveTags.every((t: any) => typeof t.Key === "string" && typeof t.Value === "string" && /^(project|environment|managed-by|ogevia:.*)$/.test(t.Key)) || !liveTags.some((t: any) => t.Key === "environment" && t.Value === "prod")) throw new Error("Only reviewed TEST Handler metadata tags may be preserved");
      (this.handler.node.defaultChild as lambda.CfnFunction).addPropertyOverride("Tags", liveTags);
    }

    const authorizer = new HttpJwtAuthorizer(
      "CognitoJwt",
      cognitoIssuer(config.region, trustedUserPoolId),
      { jwtAudience: [...trustedClientIds] },
    );

    this.api = new apigw.HttpApi(this, "Api", {
      description: "Ogevia Service Verification API",
      createDefaultStage: false,
      corsPreflight: {
        // API Gateway rejects a duplicated origin (HTTP 400, found on the 2026-11-01 production deploy), so drop repeats and keep first-seen order.
        allowOrigins: [...new Set([...config.auth.allowedOrigins, ...(props.extraAllowedOrigins ?? [])])],
        allowMethods: [
          apigw.CorsHttpMethod.GET,
          apigw.CorsHttpMethod.POST,
          apigw.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ["authorization", "content-type", "idempotency-key"],
        maxAge: Duration.hours(1),
      },
    });

    // Access log fields exclude path, query string, body, headers, and source
    // IP so no identifier beyond the route template ever reaches the logs.
    new apigw.HttpStage(this, "DefaultStage", {
      httpApi: this.api,
      stageName: "$default",
      autoDeploy: true,
      throttle: { rateLimit: 20, burstLimit: 50 },
      accessLogSettings: {
        destination: new apigw.LogGroupLogDestination(this.accessLogGroup),
        format: AccessLogFormat.custom(
          JSON.stringify({
            requestId: "$context.requestId",
            requestTime: "$context.requestTime",
            routeKey: "$context.routeKey",
            status: "$context.status",
            responseLatency: "$context.responseLatency",
            integrationStatus: "$context.integrationStatus",
            authorizerError: "$context.authorizer.error",
          }),
        ),
      },
    });

    new CfnOutput(this, "ApiUrl", { value: this.api.apiEndpoint });

    // ONE invoke permission for the whole API instead of one per route. A Lambda
    // resource policy is capped at 20 KB; per-route statements (about 340 bytes
    // each) passed it at 60 routes (deploy of 2026-10-04). The source ARN still
    // names only this API (arn:aws:execute-api:<region>:<account>:<apiId>/*/*/*);
    // who may call each route is unchanged: the JWT authorizer on every
    // non-public route decides that, not this permission.
    const integration = new HttpLambdaIntegration("Handler", this.handler, { scopePermissionToRoute: false });
    assertPublicRoutesApproved(SERVICE_VERIFICATION_ROUTES);
    for (const route of SERVICE_VERIFICATION_ROUTES.filter((r) => !r.feature || config.features[r.feature] || (r.feature === "liveTestRepairs" && !!baseline))) {
      const created = this.api.addRoutes({
        path: route.path,
        methods: [route.method],
        integration,
        ...(route.public ? {} : { authorizer }),
      });
      // Each stack keeps the logical ids its live copy already has. Production's repair routes are all named *0102; TEST's are not.
      const retainedId: Record<string, string> = {
        "GET /v1/business-documents": baseline ? "BusinessDocumentsGet0102" : "BusinessDocumentsGet0095",
        "POST /v1/business-documents": baseline ? "BusinessDocumentsPost0102" : "BusinessDocumentsPost0095",
        "POST /v1/checkin": "QrCheckinPost0102",
        "POST /v1/clients/{clientId}/qr-card": "ClientQrCardPost0102",
        ...(baseline ? { "GET /v1/reports/missing-visits": "MissingVisitsGet0102", "POST /v1/shifts/{shiftId}/missing-visit": "MissingVisitPost0102" } : {}),
      };
      const logicalId = retainedId[`${route.method} ${route.path}`];
      if (route.feature === "liveTestRepairs" && logicalId) {
        for (const r of created) (r.node.defaultChild as apigw.CfnRoute).overrideLogicalId(logicalId);
      }
      if (route.feature === "liveTestRepairs") {
        // The accepted live-derived routes contain Type/Properties only. CDK's
        // CLI path metadata must not turn them into unrelated live changes.
        for (const r of created) (r.node.defaultChild as apigw.CfnRoute).addDeletionOverride("Metadata");
      }
      if (route.public) {
        for (const r of created) Validations.of(r).acknowledge({ id: "AwsSolutions-APIG4", reason: PUBLIC_ROUTE_ACKNOWLEDGEMENT });
      }
    }

    // Scheduled caregiver-compliance run (0055). Defined here, so a deploy of this stack creates it; not deployed yet: deploying it is a YELLOW action (a new EventBridge rule and a second
    // Lambda invoke permission) and needs the owner's approval. It invokes the SAME handler with a constant payload that API Gateway can
    // never produce; the handler then calls ogevia_api.system_compliance_* and applies the 14-day CPR/TB period when it ends, whether or
    // not anyone opens a caregiver profile. Enforcement itself does not depend on this run (the gate reads the records live); the run
    // materialises the hold, the flags on affected shifts and the audit entries. Cost: EventBridge scheduled rules are free, and
    // 96 invocations a day are far below any Lambda charge. Remove the rule and the hold is still enforced; only the flags lag.
    new events.Rule(this, "ComplianceSweep", {
      description: "Applies the caregiver compliance rules (approved background check, CPR/TB within 14 days of hire) for every agency that has enforcement on.",
      schedule: events.Schedule.rate(Duration.minutes(15)),
      targets: [
        new targets.LambdaFunction(this.handler, {
          event: events.RuleTargetInput.fromObject({ "ogevia-task": "compliance-sweep" }),
          retryAttempts: 1,
        }),
      ],
    });

    // Release Train 2: the notification run (cover-shift auto-notify and the email outbox). Created only when features.notifications is on; every five minutes; an agency
    // with all settings off costs one empty query. Same handler, constant payload that API Gateway can never produce.
    if (config.features.notifications) {
      new events.Rule(this, "NotifySweep", {
        description: "Creates cover-shift notifications for agencies with auto-notify on and sends due notification emails (with retry).",
        schedule: events.Schedule.rate(Duration.minutes(5)),
        targets: [new targets.LambdaFunction(this.handler, { event: events.RuleTargetInput.fromObject({ "ogevia-task": "notify-sweep" }), retryAttempts: 1 })],
      });
    }

    // Exact finding IDs. lib/template-scan.ts independently fails any wildcard
    // action and any Resource "*" outside the ENI action list.
    Validations.of(policy).acknowledge({
      id: "AwsSolutions-IAM5[Resource::*]",
      reason:
        "Only the five ec2 ENI actions Lambda VPC attachment needs; DescribeNetworkInterfaces has no resource-level permissions.",
    });
    Validations.of(policy).acknowledge({
      id: `AwsSolutions-IAM5[Resource::${signatureObjectsArn}]`,
      reason:
        "Object keys are per-visit UUIDs unknown at deploy time; restricted to the documented */*/client-signature.png shape. Tenant ownership is checked in PostgreSQL before every write and read.",
    });
    Validations.of(policy).acknowledge({
      id: `AwsSolutions-IAM5[Resource::${logoObjectsArn}]`,
      reason:
        "Agency logo keys are per-upload UUIDs unknown at deploy time; restricted to the documented */branding/logo/* shape. Only the owner can write (checked in PostgreSQL) and only agency members can read.",
    });
    Validations.of(policy).acknowledge({
      id: `AwsSolutions-IAM5[Resource::${clientDocumentObjectsArn}]`,
      reason:
        "Client document keys are per-document/per-version UUIDs unknown at deploy time; restricted to the documented */client-documents/*/* shape. Tenant and role access is checked in PostgreSQL before every write and read.",
    });
    Validations.of(policy).acknowledge({
      id: `AwsSolutions-IAM5[Resource::${documentObjectsArn}]`,
      reason:
        "Staff document keys are per-document/per-version UUIDs unknown at deploy time; restricted to the documented */documents/*/* shape. Tenant and person access is checked in PostgreSQL before every write and read.",
    });
    for (const ack of [
      {
        id: "HIPAA.Security-CloudWatchLogGroupEncrypted",
        reason:
          "CloudWatch Logs encrypts at rest with service-owned keys. Logs carry no PHI by design (access-log format and handler contract). A customer-managed key is an owner cost decision (PHASE_1_COST_MODEL.md).",
      },
      {
        id: "HIPAA.Security-LambdaConcurrency",
        reason:
          "VERIFIED account Lambda concurrency limit is 10 with 10 unreserved; AWS requires >= 10 unreserved, so no reserved concurrency can be set. API stage throttling (20 rps / 50 burst) caps load. A quota increase is a Phase 4 prerequisite.",
      },
      {
        id: "HIPAA.Security-LambdaDLQ",
        reason:
          "Invoked synchronously by API Gateway, so a failure reaches the caller. The only asynchronous invoker is the 15-minute compliance rule: it is idempotent, retried once, and a failed run surfaces in the LambdaErrors alarm; the next run repeats it.",
      },
    ]) {
      Validations.of(this).acknowledge(ack);
    }
  }
}
