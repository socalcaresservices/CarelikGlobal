import { AwsProtectedRoute } from "./aws-auth-pages";
import { ClientQrCheckin, QrSignInGate } from "./client-qr";
import { LabelPunchGate, LabelPunchPage } from "./label-punch-page";
import { normalizeLabelAddress } from "./label-address";
import { VerifySigninEmailGate, VerifySigninEmailPage } from "./verify-signin-email-page";
import { CoverageReadinessPage } from "./coverage-readiness-page";
import { CoverageDailyReportPage } from "./coverage-daily-report-page";
import { ActionNeededSettingsPage } from "./action-needed-settings-page";
import { FamilySigningSettings } from "./family-signing-panel";
import { RecordsHistoryPage } from "./records-management";
import { AvailabilityRequestsPage } from "./availability-requests-page";
import { HomeStickersPage, VerificationReportsPage } from "./verification-reports-page";
import { PlannedUsagePage } from "./planned-usage-page";
import { ServiceDeliveryPage } from "./service-delivery-page";
import { ServiceDeliveryGate } from "./service-delivery-gate";
import { CareReportPage } from "./care-report-page";
import { AuthorizationWorklistPage } from "./authorization-worklist-page";
import { ClientScheduleReportPage } from "./client-schedule-report";
// AWS build root (VITE_AUTH_PROVIDER=cognito): Cognito managed login (code +
// PKCE) -> Ogevia AWS API. Nothing in this tree creates a Supabase client.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CognitoAuthProvider, useAuth } from "@carelik/auth";
import { useMemo, useState, type PropsWithChildren } from "react";
import { useCaregiverView } from "./cg-shell-i18n";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import type { AwsApiClient } from "@/lib/aws-api";
import type { AwsRuntime } from "./aws-runtime";
import { ServiceVerificationBackendContext } from "@/lib/sv-backend";
import { createAwsServiceVerificationBackend } from "@/lib/sv-backend-aws";
import { AuthorizationImpactsPage } from "./amendment-impacts";
import { ServiceVerificationPage } from "@/pages/service-verification-page";
import { ServiceVerificationReportsPage } from "@/pages/service-verification-reports-page";
import { useOrganization } from "@/providers/organization-provider";
import { RolesPermissionsPage, StaffPage, StaffTypesPage } from "./staff-pages";
import { AuthCallbackPage, AwsLoginPage } from "./aws-auth-pages";
import { AwsOrganizationProvider } from "./aws-organization-provider";
import { AwsLanding, AwsShell } from "./aws-shell";
import { BillingReviewPage } from "./billing-review-page";
import { VisitReviewPage } from "./visit-review-page";
import { BillingRoundingSettingsPage } from "./billing-rounding";
import { VisitRulesPage } from "./visit-rules-page";
import { SettingsHubPage } from "./settings-hub-page";
import { BusinessCompliancePage } from "./business-compliance-page";
import { AccountsPage } from "./accounts-page";
import { ParentPortalPage } from "./parent-portal-page";
import { CareRequestsPage } from "./care-requests-page";
import { CaregiverAvailabilityPage } from "./caregiver-availability-page";
import { AwsHomePage } from "./home-page";
import { DocumentsPage } from "./documents-page";
import { ClientDetailPage } from "./client-detail-page";
import { ClientsPage } from "./clients-page";
import { CareTeamPage, CaregiverDetailPage } from "./care-team-page";
import { RecruitingPage } from "./recruiting";
import { ComplianceHoldsPage } from "./compliance/holds-page";
import { ServicesReviewPage } from "./readiness/service-approvals";
import { ContinuityPage } from "./continuity-page";
import { OutageVisitsPage } from "./outage-visits-page";
import { MyShiftsPage, SchedulePage } from "./schedule-page";
import { ServicesPage } from "./services-page";
import { BrandingSettingsPage, ProfilePage } from "./workspace-settings-pages";
import { OfficesPage } from "./offices";
import { NotificationCenterPage } from "./notification-center";
import { OperationsReadinessPage } from "./operations-readiness";
import { PublicCareOfferPage, PublicCareRequestPage } from "./care-public-pages";
import { FamilyGate } from "./family-app";
import { LanguageProvider } from "@/i18n";
import { ConfirmVisitPage } from "./confirm-visit-page";
import { EnvironmentProvider } from "./environment-marker";
import { ActionNeededPage } from "./action-needed-page";
import { ReportingPage } from "./reporting-page";
import { ReportsHubPage } from "./reports-hub-page";
import { NeedsAttentionPage, UpcomingStaffingPage, VisitQueuePage } from "./attention-pages";
import { RatesReviewPage } from "./rates-review-page";
import { AppearancePage } from "./appearance/appearance-page";
import { SERVICES_PATH, SHIFT_REQUESTS_PATH } from "./nav-model";

/** A moved screen keeps its old address working: same query string and fragment, history replaced. */
function MovedTo({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}

/** The Availability screen is a caregiver's own (permission availability.manage_own). Anyone else is sent Home instead of seeing a "Forbidden" page from a request that is bound to fail. */
function OwnAvailabilityOnly({ children }: PropsWithChildren) {
  const { hasPermission } = useOrganization();
  return hasPermission("availability.manage_own") ? <>{children}</> : <Navigate to="/" replace />;
}

/** The pages a caregiver can use. Anything else is an office page: a caregiver who opens one (an old bookmark, a shared link) goes to Verify Visit instead of a page that cannot load. The data is protected by the server regardless. */
const CAREGIVER_PATHS = ["/", "/checkin", "/l", "/verify-signin-email", "/service-verification", "/my-shifts", "/availability", "/documents", "/profile", "/notifications", "/schedule", "/record-care"] as const;
const isCaregiverPath = (pathname: string) => CAREGIVER_PATHS.some((p) => pathname === p || (p !== "/" && pathname === `${p}/`));
function CaregiverPathGuard({ children }: PropsWithChildren) {
  const caregiver = useCaregiverView();
  const { pathname } = useLocation();
  return caregiver && !isCaregiverPath(pathname) ? <Navigate to="/service-verification" replace /> : <>{children}</>;
}

function AwsBackendProvider({ api, children }: PropsWithChildren<{ api: AwsApiClient }>) {
  const { organizations } = useOrganization();
  const backend = useMemo(
    () => createAwsServiceVerificationBackend(api, (id) => organizations.find((o) => o.id === id)?.displayName ?? null),
    [api, organizations],
  );
  return <ServiceVerificationBackendContext.Provider value={backend}>{children}</ServiceVerificationBackendContext.Provider>;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});

/** The language belongs to the signed-in person: keyed by their identity so a second person on the same browser starts from their own saved choice (R66). */
function SignedInLanguage({ api, children }: { api: AwsApiClient; children: React.ReactNode }) {
  const { user } = useAuth();
  return <LanguageProvider api={api} userId={user?.id ?? null}>{children}</LanguageProvider>;
}

export function AwsRoutes({ api, publicApi }: { api: AwsApiClient; publicApi: AwsApiClient }) {
  const location = useLocation();
  const ProtectedRoute = location.pathname === "/checkin" ? QrSignInGate : location.pathname === "/l" ? LabelPunchGate : location.pathname === "/verify-signin-email" ? VerifySigninEmailGate : AwsProtectedRoute;
  return (
    <Routes>
      {/* Nobody is signed in on these two screens, so they keep the browser's own language choice. Without a provider the switch does nothing. */}
      <Route path="/login" element={<LanguageProvider><AwsLoginPage /></LanguageProvider>} />
      <Route path="/auth/callback" element={<LanguageProvider><AuthCallbackPage /></LanguageProvider>} />
      {/* Token links: the token is in the URL fragment (#...), never the path. */}
      <Route path="/family" element={<PublicCareRequestPage api={publicApi} />} />
      <Route path="/care" element={<PublicCareRequestPage api={publicApi} />} />
      <Route path="/care-offer" element={<PublicCareOfferPage api={publicApi} />} />
      <Route path="/confirm-visit" element={<ConfirmVisitPage api={publicApi} />} />
      <Route
        path="*"
        element={
          <ProtectedRoute key={location.pathname === "/checkin" || location.pathname === "/l" || location.pathname === "/verify-signin-email" ? location.key : "protected"}>
            <SignedInLanguage api={api}>
            <FamilyGate api={api}>
            <AwsOrganizationProvider api={api}>
              <AwsBackendProvider api={api}>
                <AwsShell>
                  <CaregiverPathGuard>
                  <Routes>
                    <Route path="/" element={<AwsLanding home={<AwsHomePage />} />} />
                    <Route path="/checkin" element={<ClientQrCheckin />} />
                    <Route path="/l" element={<LabelPunchPage />} />
                    <Route path="/verify-signin-email" element={<VerifySigninEmailPage />} />
                    <Route path="/coverage-readiness" element={<CoverageReadinessPage />} />
                    <Route path="/settings" element={<SettingsHubPage />} />
                    <Route path="/settings/coverage-report" element={<CoverageDailyReportPage />} />
                    <Route path="/settings/action-needed" element={<ActionNeededSettingsPage />} />
                    <Route path="/settings/family-signing" element={<FamilySigningSettings />} />
                    <Route path="/records-history" element={<RecordsHistoryPage />} />
                    <Route path="/verification" element={<VerificationReportsPage />} />
                    <Route path="/home-stickers" element={<HomeStickersPage />} />
                    <Route path="/planned-usage" element={<ServiceDeliveryGate><PlannedUsagePage /></ServiceDeliveryGate>} />
                    <Route path="/service-delivery" element={<ServiceDeliveryGate><ServiceDeliveryPage /></ServiceDeliveryGate>} />
                    <Route path="/authorizations/worklist" element={<AuthorizationWorklistPage />} />
                    <Route path="/reports/client-schedule" element={<ClientScheduleReportPage />} />
                    <Route path="/service-verification" element={<ServiceVerificationPage />} />
                    <Route path="/service-verification/reports" element={<ServiceVerificationReportsPage />} />
                    <Route path="/billing-review" element={<BillingReviewPage />} />
                    <Route path="/visits/:visitId" element={<VisitReviewPage />} />
                    <Route path={SHIFT_REQUESTS_PATH} element={<CareRequestsPage api={api} />} />
                    <Route path="/care-requests" element={<MovedTo to={SHIFT_REQUESTS_PATH} />} />
                    <Route path="/parent-portal" element={<ParentPortalPage />} />
                    <Route path="/accounts" element={<AccountsPage />} />
                    <Route path="/business-compliance" element={<BusinessCompliancePage />} />
                    <Route path="/staff" element={<StaffPage />} />
                    <Route path="/settings/staff-types" element={<StaffTypesPage />} />
                    <Route path="/settings/roles" element={<RolesPermissionsPage />} />
                    <Route path="/availability" element={<OwnAvailabilityOnly><CaregiverAvailabilityPage api={api} /></OwnAvailabilityOnly>} />
                    <Route path="/profile" element={<ProfilePage />} />
                    <Route path="/documents" element={<DocumentsPage />} />
                    <Route path="/clients" element={<ClientsPage />} />
                    <Route path="/clients/:clientId" element={<ClientDetailPage />} />
                    <Route path="/compliance" element={<ComplianceHoldsPage />} />
                    <Route path="/care-team" element={<CareTeamPage />} />
                    <Route path="/care-team/services-review" element={<ServicesReviewPage />} />
                    <Route path="/care-team/availability-requests" element={<AvailabilityRequestsPage />} />
                    <Route path="/care-team/recruiting" element={<RecruitingPage />} />
                    <Route path="/care-team/:caregiverRecordId" element={<CaregiverDetailPage />} />
                    <Route path={SERVICES_PATH} element={<ServicesPage />} />
                    <Route path="/services" element={<MovedTo to={SERVICES_PATH} />} />
                    <Route path="/schedule" element={<SchedulePage />} />
                    <Route path="/my-shifts" element={<MyShiftsPage />} />
                    <Route path="/record-care" element={<ServiceDeliveryGate><CareReportPage /></ServiceDeliveryGate>} />
                    <Route path="/outage-backup" element={<ContinuityPage />} />
                    <Route path="/continuity" element={<MovedTo to="/outage-backup" />} />
                    <Route path="/outage-visits" element={<OutageVisitsPage />} />
                    <Route path="/attention" element={<NeedsAttentionPage />} />
                    <Route path="/action-needed" element={<ActionNeededPage />} />
                    <Route path="/reporting" element={<ReportingPage />} />
                    <Route path="/reports" element={<ReportsHubPage />} />
                    <Route path="/authorization-impacts" element={<AuthorizationImpactsPage />} />
                    <Route path="/staffing" element={<UpcomingStaffingPage />} />
                    <Route path="/visit-review" element={<VisitQueuePage />} />
                    <Route path="/authorizations/rates" element={<RatesReviewPage />} />
                    <Route path="/settings/appearance" element={<AppearancePage />} />
                    <Route path="/settings/branding" element={<BrandingSettingsPage />} />
                    <Route path="/settings/offices" element={<OfficesPage />} />
                    <Route path="/notifications" element={<NotificationCenterPage />} />
                    <Route path="/operations-readiness" element={<OperationsReadinessPage />} />
                    <Route path="/settings/billing-rounding" element={<BillingRoundingSettingsPage />} />
                    <Route path="/settings/visit-rules" element={<VisitRulesPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                  </CaregiverPathGuard>
                </AwsShell>
              </AwsBackendProvider>
            </AwsOrganizationProvider>
            </FamilyGate>
            </SignedInLanguage>
          </ProtectedRoute>
        }
      />
    </Routes>
  );
}

export function AwsApp({ runtime }: { runtime: AwsRuntime }) {
  useState(() => { normalizeLabelAddress(); return null; });   // before the router reads the address: a sticker link written with "%23" or a trailing slash still opens the sticker page
  return (
    <BrowserRouter>
      <QueryClientProvider client={queryClient}>
        <CognitoAuthProvider client={runtime.auth}>
          <EnvironmentProvider marker={runtime.environment}>
            <AwsRoutes api={runtime.api} publicApi={runtime.publicApi} />
          </EnvironmentProvider>
        </CognitoAuthProvider>
      </QueryClientProvider>
    </BrowserRouter>
  );
}

export function AwsConfigurationError({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="max-w-md text-center">
        <p className="text-sm font-medium text-slate-900">This Ogevia build is not configured correctly.</p>
        <p className="mt-1 text-sm text-slate-600">{message}</p>
      </div>
    </div>
  );
}
