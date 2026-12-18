import { Suspense, lazy, useEffect, useState, type ComponentType } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { AuthUserDTO } from '@neqtra/types';
import { api } from './lib/api';
import { useAuthStore } from './store/auth';
import { ToastContainer } from './components/ui/ToastContainer';
import { PublicLayout } from './layouts/PublicLayout';

function lazyNamed<T extends Record<string, ComponentType<any>>, K extends keyof T>(
  loader: () => Promise<T>,
  name: K
) {
  return lazy(async () => ({ default: (await loader())[name] }));
}

function PageLoader() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center bg-[#F8F9FB] text-xs font-medium text-[#6B7280]">
      Loading workspace view...
    </div>
  );
}

const HomePage = lazyNamed(() => import('./pages/public/HomePage'), 'HomePage');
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
const LoginPage = lazyNamed(() => import('./pages/public/LoginPage'), 'LoginPage');
const RegisterPage = lazyNamed(() => import('./pages/public/RegisterPage'), 'RegisterPage');
const ForgotPasswordPage = lazyNamed(() => import('./pages/public/PasswordPages'), 'ForgotPasswordPage');
const InvitePage = lazyNamed(() => import('./pages/public/InvitePage'), 'InvitePage');
const NotFoundPage = lazyNamed(() => import('./pages/NotFoundPage'), 'NotFoundPage');
const ResetPasswordPage = lazyNamed(() => import('./pages/public/PasswordPages'), 'ResetPasswordPage');

const AppShell = lazyNamed(() => import('./layouts/AppShell'), 'AppShell');
const OverviewPage = lazyNamed(() => import('./pages/app/OverviewPage'), 'OverviewPage');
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

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const accessToken = useAuthStore((s) => s.accessToken);
  const location = useLocation();
  if (!accessToken) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user, accessToken, setUser } = useAuthStore();
  const [checking, setChecking] = useState(() => Boolean(accessToken && !user?.isPlatformAdmin));

  useEffect(() => {
    if (!accessToken || user?.isPlatformAdmin) {
      setChecking(false);
      return;
    }
    let active = true;
    api
      .get<{ user: AuthUserDTO }>('/auth/me')
      .then((res) => {
        if (active && res?.user) {
          setUser(res.user);
        }
      })
      .catch(() => {
        // ignore
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [accessToken, user?.isPlatformAdmin, setUser]);

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F9FB] text-xs text-[#6B7280]">
        Verifying Super Admin access...
      </div>
    );
  }
  if (!user?.isPlatformAdmin) {
    return <Navigate to="/app" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <>
      <Suspense fallback={<PageLoader />}>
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
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/invite" element={<InvitePage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>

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
          element={
            <ProtectedRoute>
              <AgentSetupPage />
            </ProtectedRoute>
          }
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
          <Route path="inbox" element={<InboxPage />} />
          <Route path="contacts" element={<ContactsPage />} />
          <Route path="leads" element={<LeadsPage />} />
          <Route path="leads/:id" element={<LeadDetailsPage />} />
          <Route path="pipeline" element={<PipelinePage />} />
          <Route path="team" element={<TeamPage />} />
          <Route path="agents" element={<AgentsPage />} />
          <Route path="knowledge" element={<KnowledgePage />} />
          <Route path="integrations" element={<IntegrationsHubPage />} />
          <Route path="mailboxes" element={<MailboxesPage />} />
          <Route path="meetings" element={<MeetingsPage />} />
          <Route path="meeting-reminders" element={<MeetingsPage />} />
          <Route path="automations" element={<AutomationPage />} />
          <Route path="follow-ups" element={<AutomationPage />} />
          <Route path="analytics" element={<AnalyticsPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="billing" element={<BillingPage />} />
          <Route path="api-keys" element={<ApiKeysPage />} />
          <Route path="security" element={<Navigate to="/app/settings" replace />} />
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
