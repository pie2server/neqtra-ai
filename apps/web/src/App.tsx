import { Suspense, lazy, useEffect, useState, type ComponentType } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { useAuthStore } from './store/auth';
import { useFreshProfile } from './hooks/useSession';
import { useNotificationClicks } from './hooks/useNotificationClicks';
import { useNightLook } from './styles/corbel-shell-theme';
import { ToastContainer } from './components/ui/ToastContainer';
import { BrandLoader } from './components/ui/BrandLoader';
import { PublicLayout } from './layouts/PublicLayout';
import { NoAdminAccess } from './components/admin/NoAdminAccess';

function lazyNamed<T extends Record<string, ComponentType<any>>, K extends keyof T>(
  loader: () => Promise<T>,
  name: K
) {
  return lazy(async () => ({ default: (await loader())[name] }));
}

const HomePage = lazyNamed(() => import('./pages/public/HomePage'), 'HomePage');
const DashboardBackdrop = lazy(() => import('./components/marketing/motion').then((m) => ({ default: m.DashboardBackdrop })));
const AboutPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'AboutPage');
const AgentsPublicPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'AgentsPublicPage');
const ContactPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'ContactPage');
const DemoPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'DemoPage');
const FeaturesPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'FeaturesPage');
const IntegrationsPublicPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'IntegrationsPublicPage');
const LegalPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'LegalPage');
const McpPublicPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'McpPublicPage');
const PricingPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'PricingPage');
const RoadmapPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'RoadmapPage');
const AuthPage = lazyNamed(() => import('./pages/public/AuthPage'), 'AuthPage');
const ForgotPasswordPage = lazyNamed(() => import('./pages/public/PasswordPages'), 'ForgotPasswordPage');
const InvitePage = lazyNamed(() => import('./pages/public/InvitePage'), 'InvitePage');
const NotFoundPage = lazyNamed(() => import('./pages/NotFoundPage'), 'NotFoundPage');
const VerifyEmailPage = lazyNamed(() => import('./pages/public/PasswordPages'), 'VerifyEmailPage');
const ResetPasswordPage = lazyNamed(() => import('./pages/public/PasswordPages'), 'ResetPasswordPage');

const GetAppPage = lazyNamed(() => import('./pages/public/GetAppPage'), 'GetAppPage');
const BookingPage = lazyNamed(() => import('./pages/public/BookingPage'), 'BookingPage');
const ManageBookingPage = lazyNamed(() => import('./pages/public/BookingPage'), 'ManageBookingPage');

const AppShell = lazyNamed(() => import('./layouts/AppShell'), 'AppShell');
const OverviewPage = lazyNamed(() => import('./pages/app/OverviewPage'), 'OverviewPage');
const OpenLinkPage = lazyNamed(() => import('./pages/app/OpenLinkPage'), 'OpenLinkPage');
const PhoneAppPage = lazyNamed(() => import('./pages/app/PhoneAppPage'), 'PhoneAppPage');
const SetupPage = lazyNamed(() => import('./pages/public/SetupPage'), 'SetupPage');
const ReceptionistPage = lazyNamed(() => import('./pages/app/ReceptionistPage'), 'ReceptionistPage');
const OAuthCallbackPage = lazyNamed(() => import('./pages/app/OAuthCallbackPage'), 'OAuthCallbackPage');
const SettingsPage = lazyNamed(() => import('./pages/app/SettingsPage'), 'SettingsPage');
const InboxPage = lazyNamed(() => import('./pages/app/InboxPage'), 'InboxPage');
const ContactsPage = lazyNamed(() => import('./pages/app/ContactsPage'), 'ContactsPage');
const LeadsPage = lazyNamed(() => import('./pages/app/LeadsPage'), 'LeadsPage');
const LeadDetailsPage = lazyNamed(() => import('./pages/app/LeadDetailsPage'), 'LeadDetailsPage');
const PipelinePage = lazyNamed(() => import('./pages/app/PipelinePage'), 'PipelinePage');
const TeamPage = lazyNamed(() => import('./pages/app/TeamPage'), 'TeamPage');
const AgentsPage = lazyNamed(() => import('./pages/app/AgentsPage'), 'AgentsPage');
const AgentSetupPage = lazyNamed(() => import('./pages/app/AgentSetupPage'), 'AgentSetupPage');
const KnowledgePage = lazyNamed(() => import('./pages/app/KnowledgePage'), 'KnowledgePage');
const IntegrationsHubPage = lazyNamed(() => import('./pages/app/IntegrationsHubPage'), 'IntegrationsHubPage');
const MailboxesPage = lazyNamed(() => import('./pages/app/MailboxesPage'), 'MailboxesPage');
const MeetingsPage = lazyNamed(() => import('./pages/app/MeetingsPage'), 'MeetingsPage');
const AutomationPage = lazyNamed(() => import('./pages/app/AutomationPage'), 'AutomationPage');
const NotificationsPage = lazyNamed(() => import('./pages/app/NotificationsPage'), 'NotificationsPage');
const AnalyticsPage = lazyNamed(() => import('./pages/app/AnalyticsPage'), 'AnalyticsPage');
const BillingPage = lazyNamed(() => import('./pages/app/BillingPage'), 'BillingPage');
const SupportPage = lazyNamed(() => import('./pages/app/SupportPage'), 'SupportPage');
const ApiKeysPage = lazyNamed(() => import('./pages/app/ApiKeysPage'), 'ApiKeysPage');
const SetupWizardPage = lazyNamed(() => import('./pages/app/SetupWizardPage'), 'SetupWizardPage');

const AdminLayout = lazyNamed(() => import('./layouts/AdminLayout'), 'AdminLayout');
const AdminOverviewPage = lazyNamed(() => import('./pages/admin/AdminOverviewPage'), 'AdminOverviewPage');
const AdminOrganizationsPage = lazyNamed(() => import('./pages/admin/AdminOrganizationsPage'), 'AdminOrganizationsPage');
const AdminWorkspacesPage = lazyNamed(() => import('./pages/admin/AdminWorkspacesPage'), 'AdminWorkspacesPage');
const AdminSubscriptionsPage = lazyNamed(() => import('./pages/admin/AdminRevenueBillingPage'), 'AdminSubscriptionsPage');
const AdminBillingPage = lazyNamed(() => import('./pages/admin/AdminRevenueBillingPage'), 'AdminBillingPage');
const AdminAiUsagePage = lazyNamed(() => import('./pages/admin/AdminAiUsagePage'), 'AdminAiUsagePage');
const AdminAgentsPage = lazyNamed(() => import('./pages/admin/AdminOperationsPages'), 'AdminAgentsPage');
const AdminWorkflowsPage = lazyNamed(() => import('./pages/admin/AdminOperationsPages'), 'AdminWorkflowsPage');
const AdminIntegrationsPage = lazyNamed(() => import('./pages/admin/AdminOperationsPages'), 'AdminIntegrationsPage');
const AdminInboxMonitorPage = lazyNamed(() => import('./pages/admin/AdminOperationsPages'), 'AdminInboxMonitorPage');
const AdminSecurityPage = lazyNamed(() => import('./pages/admin/AdminGovernancePages'), 'AdminSecurityPage');
const AdminSupportPage = lazyNamed(() => import('./pages/admin/AdminGovernancePages'), 'AdminSupportPage');
const AdminSystemHealthPage = lazyNamed(() => import('./pages/admin/AdminGovernancePages'), 'AdminSystemHealthPage');
const AdminSettingsPage = lazyNamed(() => import('./pages/admin/AdminGovernancePages'), 'AdminSettingsPage');
const AdminAccountPage = lazyNamed(() => import('./pages/admin/AdminAccountPage'), 'AdminAccountPage');
const AdminServicesPage = lazyNamed(() => import('./pages/admin/AdminServicesPage'), 'AdminServicesPage');
const AdminPhonePage = lazyNamed(() => import('./pages/admin/AdminPhonePage'), 'AdminPhonePage');
const AdminUsersPage = lazyNamed(() => import('./pages/admin/AdminUsersPage'), 'AdminUsersPage');
const AdminPlansPage = lazyNamed(() => import('./pages/admin/AdminPlansPage'), 'AdminPlansPage');
const AdminAIPage = lazyNamed(() => import('./pages/admin/AdminAIPage'), 'AdminAIPage');
const AdminFeatureFlagsPage = lazyNamed(() => import('./pages/admin/AdminFeatureFlagsPage'), 'AdminFeatureFlagsPage');
const AdminAuditLogsPage = lazyNamed(() => import('./pages/admin/AdminAuditLogsPage'), 'AdminAuditLogsPage');
const AdminBrandStudioPage = lazyNamed(() => import('./pages/admin/AdminBrandStudioPage'), 'AdminBrandStudioPage');
const AdminWebsiteStudioPage = lazyNamed(() => import('./pages/admin/AdminWebsiteStudioPage'), 'AdminWebsiteStudioPage');
const AdminAppStudioPage = lazyNamed(() => import('./pages/admin/AdminAppStudioPage'), 'AdminAppStudioPage');
const AdminComponentRegistryPage = lazyNamed(() => import('./pages/admin/AdminComponentRegistryPage'), 'AdminComponentRegistryPage');
const AdminReleasesPage = lazyNamed(() => import('./pages/admin/AdminReleasesPage'), 'AdminReleasesPage');
const AdminTenantControlPage = lazyNamed(() => import('./pages/admin/AdminTenantControlPage'), 'AdminTenantControlPage');
const CustomMarketingPage = lazyNamed(() => import('./pages/public/MarketingPages'), 'CustomMarketingPage');

const MOBILE_MEDIA_QUERY = '(max-width: 767px)';
const INITIAL_MOBILE_BOOT_MS = 650;

function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const accessToken = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const { pathname, search } = useLocation();
  if (!accessToken) {
    const next = encodeURIComponent(pathname + search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  // Pure platform admins without an organization belong in /admin, not /app
  if (
    pathname.startsWith('/app') &&
    user?.isPlatformAdmin &&
    (!user.organizations || user.organizations.length === 0)
  ) {
    return <Navigate to="/admin" replace />;
  }
  return <>{children}</>;
}

/** Agents are edited in a window on the agents page. */
function EditAgentRedirect() {
  const { id } = useParams();
  return <Navigate to={`/app/agents?edit=${id}`} replace />;
}

/** Signed-in people don't need to log in or sign up. */
function GuestRoute({ children }: { children: React.ReactNode }) {
  // Only on arrival: after signing in, the page itself decides where to go next
  const [redirectTo] = useState(() => {
    const { accessToken, user } = useAuthStore.getState();
    if (!accessToken || !user) return null;
    // The sign-in page checks ?next= and goes there itself
    if (new URLSearchParams(window.location.search).has('next')) return null;
    return user.isPlatformAdmin ? '/admin' : '/app';
  });
  if (redirectTo) return <Navigate to={redirectTo} replace />;
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const profile = useFreshProfile();
  // Admin rights may have been given after this browser signed in
  if (profile.isLoading) return <BrandLoader fullScreen />;
  if (!(profile.data ?? user)?.isPlatformAdmin) return <NoAdminAccess />;
  return <>{children}</>;
}

export function App() {
  useNotificationClicks();
  const { night, dashboard } = useNightLook(useLocation().pathname);
  const [booting, setBooting] = useState(() => isMobileViewport());

  useEffect(() => {
    if (!booting) return;
    const timer = setTimeout(() => setBooting(false), INITIAL_MOBILE_BOOT_MS);
    return () => clearTimeout(timer);
  }, [booting]);

  if (booting) {
    return <BrandLoader fullScreen />;
  }

  return (
    <>
      {night && dashboard && (
        <Suspense fallback={null}>
          <DashboardBackdrop />
        </Suspense>
      )}
      <Suspense fallback={<BrandLoader fullScreen />}>
        <Routes>
        {/* Public Marketing & Auth Routes */}
        <Route element={<PublicLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/ai-agents" element={<AgentsPublicPage />} />
          <Route path="/integrations" element={<IntegrationsPublicPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/mcp" element={<McpPublicPage />} />
          <Route path="/demo" element={<DemoPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/roadmap" element={<RoadmapPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/privacy" element={<LegalPage type="privacy" />} />
          <Route path="/terms" element={<LegalPage type="terms" />} />
          <Route path="/cookies" element={<LegalPage type="cookies" />} />
          <Route path="/p/:slug" element={<CustomMarketingPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/invite" element={<InvitePage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        {/* One element for both, so that switching between them animates instead of reloading */}
        <Route element={<GuestRoute><AuthPage /></GuestRoute>}>
          <Route path="/login" element={null} />
          <Route path="/register" element={null} />
        </Route>

        <Route path="/setup" element={<SetupPage />} />

        {/* Customers book here without an account */}
        <Route path="/get-app" element={<GetAppPage />} />
        <Route path="/book/:slug/:type?" element={<BookingPage />} />
        <Route path="/book/manage/:token" element={<ManageBookingPage />} />

        {/* Full-Page Inbox Agent Setup & Edit Wizard */}
        <Route
          path="/app/agents/new"
          element={
            <ProtectedRoute>
              <AgentSetupPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/app/agents/:id/edit"
          element={<EditAgentRedirect />}
        />

        {/* Authenticated Multi-Tenant SaaS Application */}
        <Route
          path="/app"
          element={
            <ProtectedRoute>
              <AppShell />
            </ProtectedRoute>
          }
        >
          <Route index element={<OverviewPage />} />
          <Route path="setup" element={<SetupWizardPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="phone" element={<PhoneAppPage />} />
          <Route path="inbound-calls" element={<ReceptionistPage />} />
          <Route path="receptionist" element={<Navigate to="/app/inbound-calls" replace />} />
          {/* Older notifications link here */}
          <Route path="smart-dialer" element={<Navigate to="/app/inbound-calls" replace />} />
          <Route path="open" element={<OpenLinkPage />} />
          <Route path="inbox" element={<InboxPage />} />
          <Route path="contacts" element={<ContactsPage />} />
          <Route path="leads" element={<LeadsPage />} />
          <Route path="leads/:id" element={<LeadDetailsPage />} />
          <Route path="pipeline" element={<PipelinePage />} />
          <Route path="team" element={<TeamPage />} />
          <Route path="agents" element={<AgentsPage />} />
          <Route path="knowledge" element={<KnowledgePage />} />
          <Route path="integrations" element={<IntegrationsHubPage />} />
          <Route path="integrations/callback" element={<OAuthCallbackPage />} />
          <Route path="mailboxes" element={<MailboxesPage />} />
          <Route path="meetings" element={<MeetingsPage />} />
          <Route
            path="meeting-reminders"
            element={<Navigate to="/app/meetings?tab=reminders" replace />}
          />
          <Route path="automations" element={<AutomationPage />} />
          <Route path="follow-ups" element={<AutomationPage />} />
          <Route path="analytics" element={<AnalyticsPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="billing" element={<BillingPage />} />
          <Route path="api-keys" element={<ApiKeysPage />} />
          <Route path="support" element={<SupportPage />} />
          <Route path="security" element={<Navigate to="/app/settings?tab=security" replace />} />
          <Route path="workflows" element={<Navigate to="/app/automations" replace />} />
          <Route path="*" element={<NotFoundPage inApp />} />
        </Route>

        {/* Platform Super Admin */}
        <Route
          path="/admin"
          element={
            <ProtectedRoute>
              <AdminRoute>
                <AdminLayout />
              </AdminRoute>
            </ProtectedRoute>
          }
        >
          <Route index element={<AdminOverviewPage />} />
          <Route path="overview" element={<AdminOverviewPage />} />
          <Route path="organizations" element={<AdminOrganizationsPage />} />
          <Route path="tenants" element={<AdminOrganizationsPage />} />
          <Route path="users" element={<AdminUsersPage />} />
          <Route path="account" element={<AdminAccountPage />} />
          <Route path="phone" element={<AdminPhonePage />} />
          <Route path="workspaces" element={<AdminWorkspacesPage />} />
          <Route path="subscriptions" element={<AdminSubscriptionsPage />} />
          <Route path="billing" element={<AdminBillingPage />} />
          <Route path="plans" element={<AdminPlansPage />} />
          <Route path="ai-usage" element={<AdminAiUsagePage />} />
          <Route path="ai" element={<AdminAIPage />} />
          <Route path="agents" element={<AdminAgentsPage />} />
          <Route path="integrations" element={<AdminIntegrationsPage />} />
          <Route path="inbox-monitor" element={<AdminInboxMonitorPage />} />
          <Route path="workflows" element={<AdminWorkflowsPage />} />
          <Route path="support" element={<AdminSupportPage />} />
          <Route path="audit-logs" element={<AdminAuditLogsPage />} />
          <Route path="security" element={<AdminSecurityPage />} />
          <Route path="system-health" element={<AdminSystemHealthPage />} />
          <Route path="settings" element={<AdminSettingsPage />} />
          <Route path="services" element={<AdminServicesPage />} />
          <Route path="feature-flags" element={<AdminFeatureFlagsPage />} />
          <Route path="studio/brand" element={<AdminBrandStudioPage />} />
          <Route path="studio/website" element={<AdminWebsiteStudioPage />} />
          <Route path="studio/app" element={<AdminAppStudioPage />} />
          <Route path="studio/components" element={<AdminComponentRegistryPage />} />
          <Route path="studio/releases" element={<AdminReleasesPage />} />
          <Route path="tenant" element={<AdminTenantControlPage />} />
          <Route path="tenant/:orgId" element={<AdminTenantControlPage />} />
          <Route path="tenant/:orgId/:section" element={<AdminTenantControlPage />} />
        </Route>
        </Routes>
      </Suspense>
      <ToastContainer />
    </>
  );
}
