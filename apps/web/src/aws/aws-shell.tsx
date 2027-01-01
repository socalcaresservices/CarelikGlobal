import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PropsWithChildren } from "react";
import { confirmLeave } from "./unsaved-changes";
import { Link, Navigate, useLocation } from "react-router-dom";
import {
  CalendarDays,
  ChevronDown,
  ChartNoAxesColumn,
  ClipboardCheck,
  HeartHandshake,
  LayoutDashboard,
  LogOut,
  Menu,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  PenLine,
  Settings,
  TriangleAlert,
  UserCircle,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAuth } from "@carelik/auth";
import { LanguageSwitch } from "@/i18n";
import { useCgT } from "./cg-shell-i18n";
import { cn } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { EXCEPTIONS_ROUTE } from "./action-needed";
import { NotificationsBell } from "./notifications-bell";
import { AwsGlobalSearch } from "./global-search";
import { OfficeSelector } from "./office-access";
import { useNotificationCenter } from "./notification-center-data";
import { useOperationsReadinessAvailable } from "./operations-readiness-data";
import { PageHelpButton, PageHelpProvider } from "./ui/page-help";
import { PendingInvitations } from "./pending-invitations";
import { AppearanceApplier } from "./appearance/use-appearance";
import { useAttentionCounts, useBranding, useLogo, useMyDisplayName, viewKind } from "./aws-workspace";
import { EnvironmentBanner } from "./environment-marker";
import { AUTHORIZATIONS_PATH, currentLink, isCalendarView, isExceptionsView, isReportView, isSidebarCurrent, isVisitListView, landingOf, linkKey, REPORTS_PATH, SERVICES_PATH, SHIFT_REQUESTS_PATH, tabsOf, visibleGroups, type NavGroup, type NavLinkDef } from "./nav-model";
import { useHomeLabelsAvailable, useServiceDeliveryAvailable } from "./home-labels-data";
import { useWorklistAvailable } from "./authorization-worklist-data";
import { useCoverageReadiness } from "./coverage-readiness-data";

export const EXCEPTIONS_PATH = EXCEPTIONS_ROUTE;
const DEFAULT_ACCENT = "#0f172a"; // slate-900: the colour used before agency branding existed
const COLLAPSE_KEY = "ogevia.sidebar.collapsed";
/** The icon of each group (the only icons in the sidebar, all the same size). */
const GROUP_ICON: Record<NavGroup, LucideIcon> = { Dashboard: LayoutDashboard, "Action Needed": TriangleAlert, Clients: Users, Caregivers: HeartHandshake, Scheduling: CalendarDays, Approvals: ClipboardCheck, Reports: ChartNoAxesColumn, Setup: Settings, "My Work": PenLine };
/** Workflow colour per area (theme tokens `--og-area-*`, each at least 4.5:1 on the menu in every background). Status colour is separate: amber = waiting, red = blocking. */
const AREA_TOKEN: Partial<Record<NavGroup, string>> = { Clients: "clients", Caregivers: "caregivers", Scheduling: "scheduling", Approvals: "approvals", Reports: "reports" };
const areaColour = (group: NavGroup): string | undefined => (AREA_TOKEN[group] ? `rgb(var(--og-area-${AREA_TOKEN[group]}))` : undefined);
const areaTint = (group: NavGroup): string | undefined => (AREA_TOKEN[group] ? `rgb(var(--og-area-${AREA_TOKEN[group]}) / 0.08)` : undefined);
/** The side the menu sits on. Owner, 2026-12-03: right. (2026-10-18 checklist G02 had chosen left; the newer instruction wins. Change this one value to move it back.) */
const MENU_SIDE: "right" | "left" = "left";
const MOBILE_QUERY = "(max-width: 767px)";

/** The remembered sidebar choice. Storage can be blocked (private windows), so every access is guarded. */
function readCollapsed(): boolean {
  // A person who has chosen keeps their choice. With no choice yet, a tablet-width screen (768-1023 px) starts with the icon rail so the page keeps its width
  // (an open 256 px menu left about 510 px and tables scrolled sideways); wider screens start open as before.
  const tabletDefault = typeof window !== "undefined" && window.innerWidth >= 768 && window.innerWidth < 1024;
  try {
    const saved = window.localStorage.getItem(COLLAPSE_KEY);
    return saved === null ? tabletDefault : saved === "1";
  } catch {
    return tabletDefault;
  }
}

function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = useCallback(() => {
    setCollapsed((c) => {
      const next = !c;
      try {
        window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        /* the choice still applies for this session */
      }
      return next;
    });
  }, []);
  return [collapsed, toggle] as const;
}

/** True below 768px. Without matchMedia (tests) the desktop layout is used. */
function useIsMobile() {
  const [mobile, setMobile] = useState(() => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(MOBILE_QUERY).matches : false));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return mobile;
}

function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

/**
 * Shell for the AWS build: agency identity, the signed-in person and their view
 * (OWNER / ADMINISTRATOR / MANAGER / CAREGIVER VIEW), ACTION NEEDED, and role-appropriate
 * navigation in a collapsible right-hand menu (a drawer below 768px). Navigation only decides what is
 * shown; every screen's data is authorized again in PostgreSQL.
 */
export function AwsShell({ children }: PropsWithChildren) {
  const { signOut, user } = useAuth();
  const { organizations, activeOrganization, activeOrganizationId, setActiveOrganizationId, hasPermission, role, loading } = useOrganization();
  const { displayName, loading: nameLoading } = useMyDisplayName();
  const { t: ct, cg: caregiverView } = useCgT();   // caregiver view: the shared EN | ES language; staff and management always see English
  const branding = useBranding();
  const logo = useLogo();
  const attention = useAttentionCounts(); // per-area work-waiting badges in the navigation (server counts; the web never recomputes them)
  const location = useLocation();
  const [collapsedPref, toggleCollapsed] = useSidebarCollapsed();
  const isMobile = useIsMobile();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});   // groups the person opened or closed by hand; the group of the current page is opened whenever the page moves into it
  const [seenGroup, setSeenGroup] = useState<string | null>(null);
  const [tip, setTip] = useState<{ label: string; top: number } | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const asideRef = useRef<HTMLElement>(null);

  // The drawer is always expanded; the remembered choice only applies to the desktop sidebar.
  const collapsed = collapsedPref && !isMobile;
  const drawerShown = isMobile && drawerOpen;
  const sidebarHidden = isMobile && !drawerOpen;

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    menuButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!isMobile) setDrawerOpen(false);
  }, [isMobile]);

  // Going back or forward (or any route change) closes the drawer; the route itself is never changed by opening or closing it.
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (drawerShown) closeButtonRef.current?.focus();
  }, [drawerShown]);

  // On a phone the tabs scroll inside their strip: keep the tab of the open page in view.
  useEffect(() => {
    const tab = document.querySelector<HTMLElement>('[data-testid="section-tabs"] [aria-current="page"]');
    if (tab && typeof tab.scrollIntoView === "function") tab.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [location.pathname, location.search]);

  const opsReadiness = useOperationsReadinessAvailable(!loading && !!activeOrganizationId && (hasPermission("visits.read") || hasPermission("shifts.manage")));   // the link appears only where the switch is on
  const center = useNotificationCenter(!loading && !!activeOrganizationId);   // the Notifications link appears only where the notifications switch is on
  const { available: verificationOn } = useHomeLabelsAvailable(!loading && !!activeOrganizationId && hasPermission("visits.read"));   // 0124: the Visit verification link appears only where the homeLabels switch is on
  const { available: serviceDeliveryOn } = useServiceDeliveryAvailable(!loading && !!activeOrganizationId && hasPermission("visits.read"));   // 0145-0154: Planned usage and Service delivery appear only where the serviceDelivery switch is on (homeLabels alone is not enough)
  const { available: worklistOn } = useWorklistAvailable(!loading && !!activeOrganizationId && hasPermission("authorizations.read"));   // 0125: the Authorization Worklist link appears only where its switch is on
  const coverage = useCoverageReadiness(!loading && !!activeOrganizationId && hasPermission("shifts.manage"));   // 0128: the Coverage readiness link appears only where its switch is on
  if (loading) {
    return <div className="flex min-h-screen flex-col"><EnvironmentBanner /><div className="flex flex-1 items-center justify-center"><p className="text-sm text-slate-500">Loading…</p></div></div>;
  }
  if (!activeOrganizationId) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="max-w-sm space-y-3 text-center">
          <PendingInvitations />
          <p className="text-sm font-medium text-slate-900">Your account is not active in any organization.</p>
          <p className="mt-1 text-sm text-slate-600">Ask your organization administrator to grant access.</p>
          <button type="button" className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-sm" onClick={() => void signOut()}>Sign out</button>
        </div>
      </div>
    );
  }

  const view = viewKind(role);
  const isCaregiver = view === "CAREGIVER";
  const hasCaregiverAccess = isCaregiver || hasPermission("availability.manage_own");
  const canSeeAttention = hasPermission("visits.read");
  const canReadVisits = hasPermission("visits.read");
  // The same destinations and the same permission conditions as before; only the grouping and the labels changed. Sidebar items are the first of each group's tabs;
  // `tabOnly` pages keep their place in the strip of tabs above the page and are highlighted under the sidebar item named in `under`.
  const canManageVisits = hasPermission("visits.manage");
  const canBill = hasPermission("billing.visits.read");
  const canSettings = hasPermission("organization.update");
  const staff = !isCaregiver;
  // R20: a caregiver on a phone gets four large tabs at the bottom (My Schedule, Verify Visit, Availability, My documents) instead of a menu of the same four.
  const caregiverBar = isCaregiver && isMobile;
  const canServices = hasPermission("authorizations.read");
  const canContinuity = hasPermission("continuity.export");
  // The sidebar item a settings page is highlighted under: the first Setup page of this person's that holds agency settings.
  const settingsUnder = canSettings ? "Agency and offices" : canServices ? "Services" : "Outage backup";
  const links: NavLinkDef[] = [
    // Dashboard: the home page and what needs action today.
    { to: "/", label: "Dashboard", group: "Dashboard", show: staff },
    { to: "/action-needed", label: "Action needed", group: "Action Needed", show: staff && canSeeAttention },
    { to: "/operations-readiness", label: "Operations readiness", group: "Dashboard", show: staff && opsReadiness },
    // Release Train 2 (0113): the notification centre. Caregivers find it under My Work; staff reach it from the bell in the top bar only (Owner, 2026-12-30).
    { to: "/notifications", label: center.unread > 0 ? ct("cg.shell.nav.notificationsCount", { n: center.unread }) : ct("cg.shell.nav.notifications"), group: staff ? "Dashboard" : "My Work", tabOnly: staff, under: "Dashboard", show: center.available && (staff || hasCaregiverAccess) },
    // Clients: people we serve, their authorizations and visit stickers.
    { to: "/clients", label: "Clients", group: "Clients", show: hasPermission("clients.names.read") },
    { to: "/authorizations/worklist", label: "Authorization worklist", group: "Clients", show: staff && hasPermission("authorizations.read") && worklistOn },
    // There is no Care Plans page: the closest existing screen is the review of authorization changes (see docs/releases/2026-10-26-redesign).
    { to: AUTHORIZATIONS_PATH, label: "Authorization changes", group: "Clients", show: hasPermission("authorizations.update") || hasPermission("shifts.manage") },
    { to: "/home-stickers", label: "Home stickers", group: "Clients", show: staff && hasPermission("clients.manage") && verificationOn },
    // Caregivers: finding, onboarding, clearing and keeping caregivers.
    { to: "/care-team", label: "Caregivers", group: "Caregivers", show: hasPermission("caregivers.manage") || hasPermission("caregivers.read") || canManageVisits },
    { to: "/care-team/recruiting", label: "Recruiting", group: "Caregivers", show: hasPermission("caregivers.manage") },
    { to: "/documents", label: "Documents", group: "Caregivers", show: staff && hasPermission("documents.read") },
    // Compliance: caregivers on a hold AND the admin-approved exceptions (0123). Always listed for people who may read compliance, so it can be opened even when the action queue is empty.
    { to: "/compliance", label: "Caregiver holds", group: "Caregivers", show: staff && hasPermission("readiness.read") },
    // Scheduling: who works when.
    { to: "/schedule", label: "Schedule", group: "Scheduling", show: hasPermission("shifts.manage") || (staff && canManageVisits) },
    { to: REPORTS_PATH, search: "?view=calendar", label: "Calendar", group: "Scheduling", show: canReadVisits, matchView: isCalendarView },
    { to: "/coverage-readiness", label: coverage.data && coverage.data.summary.blocking > 0 ? `Coverage readiness (${coverage.data.summary.blocking})` : "Coverage readiness", group: "Scheduling", show: staff && hasPermission("shifts.manage") && coverage.available },
    { to: SHIFT_REQUESTS_PATH, label: "Requests", group: "Scheduling", show: hasPermission("care_requests.read") },
    // Approvals: a person approves; nothing is billed automatically. Billing opens Ready for Approval; Visits is the one workspace for exceptions, missing visits, signatures and corrections; the two are never merged.
    { to: "/billing-review", label: "Billing", group: "Approvals", show: canBill },
    { to: REPORTS_PATH, search: "?view=exceptions", label: "Visits", group: "Approvals", show: canBill ? canReadVisits : staff && canManageVisits, matchView: isExceptionsView },
    { to: "/verification", label: "Visit verification", group: "Approvals", tabOnly: true, under: "Visits", show: staff && canReadVisits && verificationOn },
    { to: "/parent-portal", label: "Parent Portal", group: "Approvals", show: staff && hasPermission("care_requests.manage") },
    { to: "/outage-visits", label: "Outage records", group: "Approvals", show: staff && canManageVisits },
    // Reports.
    { to: "/reports", label: "All reports", group: "Reports", show: staff && (canReadVisits || hasPermission("shifts.manage")) },
    { to: REPORTS_PATH, search: "?view=overview", label: "Overview", group: "Reports", show: canReadVisits, matchView: isReportView },
    { to: REPORTS_PATH, label: "Visits", group: "Reports", show: canReadVisits, matchView: isVisitListView },
    { to: "/planned-usage", label: "Planned usage", group: "Reports", show: staff && canReadVisits && serviceDeliveryOn },
    { to: "/service-delivery", label: "Service delivery", group: "Reports", show: staff && canReadVisits && serviceDeliveryOn },
    { to: "/reports/client-schedule", label: "Client schedule", group: "Reports", show: hasPermission("shifts.manage") || canReadVisits },
    { to: "/records-history", label: "Records history", group: "Reports", show: staff && (hasPermission("shifts.manage") || hasPermission("authorizations.update") || hasPermission("clients.manage") || hasPermission("caregivers.manage")) },
    // Setup: administration.
    { to: "/staff", label: "People", group: "Setup", show: staff && hasPermission("staff.read") },
    { to: "/settings/roles", label: "Roles and access", group: "Setup", tabOnly: true, under: "People", show: staff && hasPermission("staff.read") },
    { to: "/settings/staff-types", label: "Staff Types", group: "Setup", tabOnly: true, under: "People", show: staff && hasPermission("staff.read") },
    { to: "/accounts", label: "Accounts", group: "Setup", tabOnly: true, under: "People", show: staff && hasPermission("accounts.manage") },
    // Offices, agency details and the letterhead preview are one page; Branding is where the details are edited.
    { to: "/settings/offices", label: "Agency and offices", group: "Setup", show: staff && canSettings },
    { to: "/settings/branding", label: "Branding", group: "Setup", tabOnly: true, under: "Agency and offices", show: staff && canSettings },
    { to: SERVICES_PATH, label: "Services", group: "Setup", show: staff && canServices },
    { to: "/business-compliance", label: "Business Compliance", group: "Setup", show: staff && hasPermission("accounts.manage") },
    { to: "/outage-backup", label: "Outage backup", group: "Setup", show: staff && canContinuity },
    // Appearance and chart settings are for staff and management; a caregiver does not see them (owner correction 2026-12-23). It is also in the menu footer next to Profile.
    { to: "/settings", label: "All settings", group: "Setup", tabOnly: true, under: settingsUnder, show: staff },
    { to: "/settings/appearance", label: "Appearance", group: "Setup", tabOnly: true, under: settingsUnder, show: staff },
    { to: "/settings/action-needed", label: "Action Needed settings", group: "Setup", tabOnly: true, under: settingsUnder, show: staff },
    { to: "/settings/family-signing", label: "Family signature reminders", group: "Setup", tabOnly: true, under: settingsUnder, show: staff && hasPermission("visits.manage") },
    { to: "/settings/coverage-report", label: "Daily coverage report", group: "Setup", tabOnly: true, under: settingsUnder, show: staff && hasPermission("shifts.manage") },
    // The caregiver's own day. There is no separate tasks page: verifying a visit is the caregiver's task.
    { to: "/my-shifts", label: ct("cg.shell.nav.mySchedule"), group: "My Work", show: hasCaregiverAccess },
    { to: "/service-verification", label: ct("cg.shell.nav.verifyVisit"), group: "My Work", show: hasCaregiverAccess },
    { to: "/availability", label: ct("cg.shell.nav.availability"), group: "My Work", show: hasCaregiverAccess },
    { to: "/documents", label: ct("cg.shell.nav.myDocuments"), group: "My Work", show: hasCaregiverAccess && hasPermission("documents.manage_own") },
  ];
  const groups = visibleGroups(links);
  // Owner, 2026-12-30: the office menu is eight lines; every other page is a tab above the page (the caregiver's My Work list is unchanged).
  const groupLabel = (g: NavGroup) => (g === "My Work" ? ct("cg.shell.nav.myWork") : g === "Scheduling" ? "Schedule" : g === "Action Needed" ? "Action needed" : g);
  // Each badge is ONE server count (COUNT_DEFINITIONS.md). Billing shows what is ready for approval and Visits to review shows exception review: the two are never merged.
  // Red only when the server says Critical.
  const counts = attention.data ?? null;
  const countOf = (l: NavLinkDef): { count: number; critical: number } | null => {
    if (!counts) return null;
    if (l.group === "Approvals" && l.label === "Visits") return counts.approvals.exceptions;
    if (l.to === "/care-team" && l.group === "Caregivers") return counts.caregivers;
    if (l.to === "/schedule") return counts.scheduling;
    if (l.to === "/billing-review") return counts.approvals.readyForApproval === null ? null : { count: counts.approvals.readyForApproval, critical: 0 };
    return null;
  };
  const badgeOf = (l: NavLinkDef): { n: number; blocking: boolean } | null => {
    const c = countOf(l);
    return c && c.count > 0 ? { n: c.count, blocking: c.critical > 0 } : null;
  };
  const current = currentLink(links, location.pathname, location.search);
  if (current && current.group !== seenGroup) {
    // The page moved into another group: open it (a group closed by hand stays closed until the page moves into it again).
    setSeenGroup(current.group);
    setOpenGroups((m) => ({ ...m, [current.group]: true }));
  }
  // The pages of the open group, as tabs above the page. A group with one page has no tabs; the caregiver's own pages keep their menu.
  const sectionTabs = current && current.group !== "My Work" && !caregiverBar ? links.filter((l) => l.show && !l.tabOnly && l.group === current.group) : [];
  const agencyName = branding.data?.displayName ?? activeOrganization?.displayName ?? "Organization";
  const accent = branding.data?.accentColor ?? DEFAULT_ACCENT;
  // R19 (owner, 2026-11-10): ONE headline number, issues needing action (Critical + Urgent). It is the bell here and the "Needs action first" list on the dashboard.
  // The separate "Needs attention now" (items) chip is gone from the header; the server still defines both counts (COUNT_DEFINITIONS.md).

  function trapFocus(e: KeyboardEvent<HTMLElement>) {
    if (!drawerShown) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      closeDrawer();
      return;
    }
    if (e.key !== "Tab") return;
    const focusable = Array.from(asideRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? []);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function showTip(label: string, el: HTMLElement) {
    if (!collapsed) return;
    const r = el.getBoundingClientRect();
    setTip({ label, top: r.top + r.height / 2 });
  }

  // Sidebar rows: 32px (44px for coarse pointers), 16px icons with an 8px gap, 13.5px text. The active page has a filled row and a bar on its left edge.
  const itemClass = (active: boolean) =>
    cn(
      "flex min-h-[44px] md:min-h-[32px] items-center gap-2 rounded-md px-2.5 py-1 text-[13.5px] leading-5 [@media(pointer:coarse)]:min-h-[44px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-og-accent",
      collapsed && "justify-center px-0",
      active ? "bg-og-active font-semibold text-og-accent shadow-[inset_3px_0_0_0_currentColor]" : "font-medium text-og-ink hover:bg-og-ink/5",
    );

  return (
    <PageHelpProvider resetKey={`${location.pathname}${location.search}`}>
    <div
      className="og-app min-h-screen bg-og-page font-og text-og-ink print:min-h-0 print:bg-white"
      style={{ "--agency-accent": accent } as CSSProperties}
      onKeyDown={(e) => {
        if (e.key === "Escape" && tip) setTip(null);
      }}
    >
      {drawerShown ? <div aria-hidden="true" className="fixed inset-0 z-40 bg-og-ink/40 md:hidden print:hidden" onClick={closeDrawer} /> : null}
      <AppearanceApplier />
      <aside
        id="aws-sidebar"
        ref={asideRef}
        hidden={sidebarHidden}
        aria-label={ct("cg.shell.nav.menu")}
        onKeyDown={trapFocus}
        className={cn(
          MENU_SIDE === "right" ? "fixed inset-y-0 right-0 z-50 flex-col border-l border-og-line bg-og-side print:hidden" : "fixed inset-y-0 left-0 z-50 flex-col border-r border-og-line bg-og-side print:hidden",
          sidebarHidden ? "hidden" : "flex",
          isMobile ? "w-[min(88vw,20rem)] shadow-2xl" : collapsed ? "w-[76px]" : "w-[232px]",
        )}
      >
        <div className={cn("flex items-center gap-2 px-3 pb-2 pt-4", collapsed ? "flex-col" : "justify-between")}>
          <div className="flex min-w-0 items-center gap-2">
            {/* No Ogevia logo image exists in the repository: the wordmark is text. */}
            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-og-link text-base font-bold text-og-on-accent">O</span>
            <span className={cn("truncate text-lg font-bold tracking-tight text-og-ink", collapsed && "sr-only")}>Ogevia</span>
          </div>
          {isMobile ? (
            <button ref={closeButtonRef} type="button" aria-label={ct("cg.shell.nav.closeMenu")} onClick={closeDrawer} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-og-ink hover:bg-og-ink/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-og-accent">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              aria-label={collapsed ? ct("cg.shell.nav.expandMenu") : ct("cg.shell.nav.collapseMenu")}
              aria-expanded={!collapsed}
              aria-controls="aws-sidebar"
              onClick={() => {
                setTip(null);
                toggleCollapsed();
              }}
              onMouseEnter={(e) => showTip(ct("cg.shell.nav.expandMenu"), e.currentTarget)}
              onFocus={(e) => showTip(ct("cg.shell.nav.expandMenu"), e.currentTarget)}
              onMouseLeave={() => setTip(null)}
              onBlur={() => setTip(null)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-og-ink hover:bg-og-ink/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-og-accent"
            >
              {collapsed ? <PanelRightOpen className="h-5 w-5" aria-hidden="true" /> : <PanelRightClose className="h-5 w-5" aria-hidden="true" />}
            </button>
          )}
        </div>

        <div className={cn("mx-3 mb-2 border-b border-og-line pb-2", collapsed && "flex justify-center")}>
          <div className="flex min-w-0 items-center gap-2">
            {logo.data ? (
              <img src={logo.data} alt={`${agencyName} logo`} className="h-8 max-w-[40px] shrink-0 object-contain" />
            ) : (
              <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-og-active text-xs font-bold text-og-active-ink">{initialsOf(agencyName)}</span>
            )}
            <div className={cn("min-w-0", collapsed && "sr-only")}>
              <p className="truncate text-[13px] font-semibold text-og-ink">{agencyName}</p>
            </div>
          </div>
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col">
        <nav id="aws-main-nav" aria-label={ct("cg.shell.nav.main")} className="flex flex-1 flex-col overflow-y-auto px-3 pb-6">
          {caregiverBar ? links.filter((l) => l.to === "/notifications" && l.show).map((l) => (
            <Link key="caregiver-notifications" to={l.to} onClick={() => setDrawerOpen(false)} data-testid="caregiver-notifications-link"
              className="mt-2 flex min-h-[44px] items-center rounded-lg border border-og-line px-3 text-sm font-medium text-og-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-og-accent">{l.label}</Link>
          )) : null}
          {(caregiverBar ? [] : groups).map(({ group, links: items }) => {
            const GroupIcon = GROUP_ICON[group];
            const isCurrentGroup = current?.group === group;
            const open = !collapsed && (openGroups[group] ?? group === "My Work");
            const tone = areaColour(group);
            const landing = landingOf(links, group);
            const waiting = tabsOf(links, group).map(badgeOf).filter((b): b is { n: number; blocking: boolean } => b !== null);
            // A closed group shows what is waiting inside it: the count when one page has work waiting, or a bare dot when several do (counts of different things are never added together).
            const groupBadge = waiting.length === 1 ? waiting[0]! : waiting.length > 1 ? { n: 0, blocking: waiting.some((b) => b.blocking) } : null;
            const badgeEl = (b: { n: number; blocking: boolean }, floating: boolean) => (
              <span
                data-testid="nav-badge"
                aria-label={b.n > 0 ? ct("cg.shell.nav.waiting", { n: b.n }) : ct("cg.shell.nav.itemsWaiting")}
                className={cn("rounded-full px-1.5 text-[11px] font-bold leading-[18px] ring-1", b.blocking ? "bg-red-100 text-red-800 ring-red-700" : "bg-amber-100 text-amber-900 ring-amber-600", floating && "absolute -mt-5 ml-4")}
              >
                {b.n > 0 ? b.n : "•"}
              </span>
            );
            const single = group !== "My Work";   // an office line opens its first page; the group's other pages are the tabs above the page
            return (
              // Settings follows the other groups, set apart by a divider.
              <div key={group} className={cn("first:mt-1", collapsed ? "mt-1.5" : "mt-1")} data-testid="nav-section">
                {collapsed || single ? (
                  // Icon-only menu: one icon per group, opening its first page. The Dashboard has one page, so it is a plain link.
                  landing ? (
                    <Link
                      to={`${landing.to}${landing.search ?? ""}`}
                      aria-current={isCurrentGroup ? "page" : undefined}
                      onClick={() => { setTip(null); if (isMobile) setDrawerOpen(false); }}
                      onMouseEnter={(e) => showTip(groupLabel(group), e.currentTarget)}
                      onFocus={(e) => showTip(groupLabel(group), e.currentTarget)}
                      onMouseLeave={() => setTip(null)}
                      onBlur={() => setTip(null)}
                      data-nav-level={single ? "section" : undefined}
                      className={itemClass(isCurrentGroup)}
                      style={isCurrentGroup && tone ? { backgroundColor: areaTint(group), color: tone } : undefined}
                    >
                      <GroupIcon className="h-4 w-4 shrink-0" aria-hidden="true" style={tone ? { color: tone } : undefined} />
                      <span className={cn("min-w-0 flex-1", collapsed && "sr-only")}>{groupLabel(group)}</span>
                      {groupBadge ? badgeEl(groupBadge, collapsed) : null}
                    </Link>
                  ) : null
                ) : (
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`nav-${group.replace(/\s+/g, "-").toLowerCase()}`}
                    onClick={() => setOpenGroups((m) => ({ ...m, [group]: !open }))}
                    className={cn(itemClass(false), "w-full text-left font-semibold", isCurrentGroup ? "text-og-accent" : "text-og-ink")}
                    style={isCurrentGroup && tone ? { color: tone } : undefined}
                    data-nav-level="section"
                  >
                    <GroupIcon className="h-4 w-4 shrink-0" aria-hidden="true" style={tone ? { color: tone } : undefined} />
                    <span className="min-w-0 flex-1 break-words">{groupLabel(group)}</span>
                    {!open && groupBadge ? badgeEl(groupBadge, false) : null}
                    <ChevronDown className={cn("h-4 w-4 shrink-0 text-og-sub transition-transform", open ? "rotate-0" : "-rotate-90")} aria-hidden="true" />
                  </button>
                )}
                {open && !single ? (
                  <ul id={`nav-${group.replace(/\s+/g, "-").toLowerCase()}`} className="mb-1 ml-[18px] mt-0.5 space-y-0.5 border-l border-og-line pl-2">
                    {items.map((l) => {
                      const active = isSidebarCurrent(l, current);
                      const badge = badgeOf(l);
                      return (
                        <li key={linkKey(l)}>
                          <Link
                            to={`${l.to}${l.search ?? ""}`}
                            aria-current={active ? "page" : undefined}
                            onClick={() => {
                              setTip(null);
                              if (isMobile) setDrawerOpen(false);
                            }}
                            data-nav-level="child"
                            style={active && tone ? { backgroundColor: areaTint(group), color: tone } : undefined}
                            className={cn(itemClass(active), "min-h-[44px] md:min-h-[30px] py-0.5 text-[13px]", "[@media(pointer:coarse)]:min-h-[44px]", !active && "text-og-sub hover:text-og-ink")}
                          >
                            <span className="min-w-0 flex-1 break-words">{l.label}</span>
                            {badge ? badgeEl(badge, false) : null}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </nav>
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-og-side to-transparent" />
        </div>

        <div className="border-t border-og-line p-3">
          <div className={cn("flex items-center gap-2", collapsed && "justify-center")}>
            <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-og-active text-xs font-bold text-og-active-ink">{displayName ? initialsOf(displayName) : <UserCircle className="h-4 w-4" />}</span>
            <div className={cn("min-w-0 flex-1", collapsed && "sr-only")}>
              <p className="text-[10.5px] font-bold uppercase tracking-wide text-og-link" data-testid="view-label">{caregiverView ? ct("cg.shell.nav.viewLabel") : `${view} VIEW`}</p>
              <p className="truncate text-[13px] leading-4 text-og-ink">
                {displayName ? (
                  <span className="font-semibold">{displayName}</span>
                ) : nameLoading ? (
                  <span className="text-og-sub">…</span>
                ) : (
                  <Link to="/profile" className="font-semibold text-amber-900 underline">{ct("cg.shell.nav.nameNotSet")}</Link>
                )}
              </p>
              <p className="truncate text-[11.5px] text-og-sub">{user?.email}</p>
            </div>
          </div>
          {caregiverView && !collapsed ? <LanguageSwitch className="mt-2 inline-flex overflow-hidden rounded-lg border border-og-line bg-og-card text-sm" /> : null}
          <div className="mt-1.5 flex flex-col">
            {displayName ? (
              <Link
                to="/profile"
                aria-current={location.pathname === "/profile" ? "page" : undefined}
                onClick={() => isMobile && setDrawerOpen(false)}
                onMouseEnter={(e) => showTip(ct("cg.shell.nav.profile"), e.currentTarget)}
                onFocus={(e) => showTip(ct("cg.shell.nav.profile"), e.currentTarget)}
                onMouseLeave={() => setTip(null)}
                onBlur={() => setTip(null)}
                className={cn(itemClass(location.pathname === "/profile"), "min-h-[44px] md:min-h-[30px] py-0.5 text-[13px]")}
              >
                <UserCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className={cn(collapsed && "sr-only")}>{ct("cg.shell.nav.profile")}</span>
              </Link>
            ) : null}
            {staff ? (
              <Link
                to="/settings/appearance"
                aria-current={location.pathname === "/settings/appearance" ? "page" : undefined}
                onClick={() => isMobile && setDrawerOpen(false)}
                onMouseEnter={(e) => showTip(ct("cg.shell.nav.appearance"), e.currentTarget)}
                onFocus={(e) => showTip(ct("cg.shell.nav.appearance"), e.currentTarget)}
                onMouseLeave={() => setTip(null)}
                onBlur={() => setTip(null)}
                className={cn(itemClass(location.pathname === "/settings/appearance"), "min-h-[44px] md:min-h-[30px] py-0.5 text-[13px]")}
              >
                <Palette className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className={cn(collapsed && "sr-only")}>{ct("cg.shell.nav.appearance")}</span>
              </Link>
            ) : null}
            {/* Every settings page this person may open, including those that are not tabs (audit 2027-01, U1). */}
            {staff ? (
              <Link
                to="/settings"
                aria-current={location.pathname === "/settings" ? "page" : undefined}
                onClick={() => isMobile && setDrawerOpen(false)}
                onMouseEnter={(e) => showTip("All settings", e.currentTarget)}
                onFocus={(e) => showTip("All settings", e.currentTarget)}
                onMouseLeave={() => setTip(null)}
                onBlur={() => setTip(null)}
                className={cn(itemClass(location.pathname === "/settings"), "min-h-[44px] md:min-h-[30px] py-0.5 text-[13px]")}
              >
                <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className={cn(collapsed && "sr-only")}>All settings</span>
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => confirmLeave(() => void signOut())}
              onMouseEnter={(e) => showTip(ct("common.signOut"), e.currentTarget)}
              onFocus={(e) => showTip(ct("common.signOut"), e.currentTarget)}
              onMouseLeave={() => setTip(null)}
              onBlur={() => setTip(null)}
              className={cn(itemClass(false), "min-h-[44px] md:min-h-[30px] py-0.5 text-left text-[13px]")}
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className={cn(collapsed && "sr-only")}>{ct("common.signOut")}</span>
            </button>
          </div>
        </div>
      </aside>
      {collapsed && tip ? (
        <div role="presentation" aria-hidden="true" className="pointer-events-none fixed z-[60] -translate-y-1/2 whitespace-nowrap rounded-lg bg-og-ink px-3 py-1.5 text-sm font-medium text-white shadow-lg" style={MENU_SIDE === "right" ? { right: 84, top: tip.top } : { left: 84, top: tip.top }}>
          {tip.label}
        </div>
      ) : null}

      <div className={cn("print:pl-0 print:pr-0", !isMobile && (MENU_SIDE === "right" ? (collapsed ? "pr-[76px]" : "pr-[232px]") : (collapsed ? "pl-[76px]" : "pl-[232px]")))}>
        <EnvironmentBanner />
        <header className="border-b border-og-line bg-og-card print:hidden" style={{ borderTop: `4px solid ${accent}` }}>
          <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 md:px-6">
            {/* Phone (S1 to S7 mockups): Menu, office, Notifications, Help, then search on its own row. The office name stays for screen readers. */}
            {!isCaregiver ? <span className="contents max-md:[&>label]:gap-0 max-md:[&>label]:text-[0px]"><OfficeSelector /></span> : null}
            {!isCaregiver ? <AwsGlobalSearch /> : null}
            {canSeeAttention ? <NotificationsBell /> : null}
            <PageHelpButton />
            {/* A user who belongs to more than one organization switches here (unchanged behaviour). */}
            {organizations.length > 1 ? (
              <select
                aria-label={ct("cg.shell.nav.organization")}
                value={activeOrganizationId}
                onChange={(e) => { const id = e.target.value; confirmLeave(() => setActiveOrganizationId(id)); }}
                className="ml-auto min-h-[40px] rounded-lg border border-og-line bg-og-card px-2 text-sm max-md:ml-0"
              >
                {organizations.map((o) => <option key={o.id} value={o.id}>{o.displayName}</option>)}
              </select>
            ) : null}
            <button
              ref={menuButtonRef}
              type="button"
              className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 rounded-lg border border-og-line px-3 text-sm font-medium text-og-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-og-link md:hidden max-md:order-first"
              aria-expanded={drawerShown}
              aria-controls="aws-sidebar"
              onClick={() => setDrawerOpen(true)}
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
              {caregiverBar ? ct("cg.shell.nav.account") : <>Menu<span className="sr-only"> · {current?.label ?? "Choose a section"}</span></>}
            </button>
          </div>
        </header>
        <main className={cn("mx-auto px-3 py-3 md:px-6 print:max-w-none print:p-0", WIDE_REPORT_PATHS.some((p) => location.pathname === p || location.pathname.startsWith(`${p}/`)) ? "max-w-[1760px]" : "max-w-[1240px]", caregiverBar && "pb-24")}>
          <PendingInvitations />
          {sectionTabs.length > 1 && current ? (
            <nav aria-label={`${groupLabel(current.group)} pages`} data-testid="section-tabs" className="-mx-3 mb-3 flex overflow-x-auto border-b border-og-line px-3 md:mx-0 md:px-0 print:hidden">
              {sectionTabs.map((l) => {
                const on = isSidebarCurrent(l, current);
                const badge = badgeOf(l);
                const tone = areaColour(current.group);
                return (
                  <Link key={linkKey(l)} to={`${l.to}${l.search ?? ""}`} aria-current={on ? "page" : undefined}
                    style={on && tone ? { color: tone, borderColor: tone } : undefined}
                    className={cn("-mb-px inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-og-accent", on ? "border-og-accent font-semibold text-og-accent" : "border-transparent text-og-sub hover:text-og-ink")}>
                    {l.label}
                    {badge ? <span data-testid="tab-badge" aria-label={badge.n > 0 ? ct("cg.shell.nav.waiting", { n: badge.n }) : ct("cg.shell.nav.itemsWaiting")} className={cn("rounded-full px-1.5 text-[11px] font-bold leading-[18px] ring-1", badge.blocking ? "bg-red-100 text-red-800 ring-red-700" : "bg-amber-100 text-amber-900 ring-amber-600")}>{badge.n}</span> : null}
                  </Link>
                );
              })}
            </nav>
          ) : null}
          {children}
        </main>
        {caregiverBar ? (
          <nav aria-label={ct("cg.shell.nav.caregiverTabs")} data-testid="caregiver-tabs" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-og-line bg-og-card pb-[env(safe-area-inset-bottom)] print:hidden">
            {links.filter((l) => l.group === "My Work" && l.show && l.to !== "/notifications").map((l) => {   // exactly four tabs: Notifications lives in the Account drawer
              const on = current !== null && linkKey(l) === linkKey(current);
              return (
                <Link
                  key={linkKey(l)}
                  to={`${l.to}${l.search ?? ""}`}
                  aria-current={on ? "page" : undefined}
                  className={cn("flex min-h-[64px] items-center justify-center px-1 text-center text-xs font-medium leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-og-accent", on ? "font-bold text-og-accent shadow-[inset_0_3px_0_0_currentColor]" : "text-og-sub")}
                >
                  {l.label}
                </Link>
              );
            })}
          </nav>
        ) : null}
      </div>
    </div>
    </PageHelpProvider>
  );
}

/** Report screens are wide tables: they use the available content area (to 1760 px) instead of the 1240 px column every other page keeps. */
const WIDE_REPORT_PATHS = ["/verification", "/service-verification/reports"];

/** Direct Hire caregivers land on My Schedule and every EOR caregiver on My clients (Owner, 2026-12-31); everyone else on Home. */
export function AwsLanding({ home }: { home: React.ReactNode }) {
  const { role, hasPermission, activeOrganization } = useOrganization();
  // A caregiver whose hire type is not set (or a server before 0182) lands on My clients, as before.
  if (role === "caregiver") return <Navigate to={(activeOrganization as { hireType?: string | null } | null)?.hireType === "direct_hire" ? "/my-shifts" : "/service-verification"} replace />;
  if (hasPermission("visits.read")) return <>{home}</>;
  return <p className="text-sm text-slate-600">Your role has no Service Verification screens.</p>;
}
