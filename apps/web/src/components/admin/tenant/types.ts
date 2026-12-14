export interface TenantDetailDTO {
  id: string;
  name: string;
  slug: string;
  status: string;
  billingEmail: string | null;
  website: string | null;
  createdAt: string;
  subscription?: {
    id: string;
    status: string;
    creditsRemaining: number;
    plan: {
      id: string;
      code: string;
      name: string;
      monthlyPriceCents: number;
      maxUsers: number;
      maxWorkspaces: number;
      maxAgents: number;
      maxActiveWorkflows: number;
      monthlyAiCredits: number;
      features?: Record<string, unknown>;
    };
  } | null;
  workspaces: Array<{
    id: string;
    name: string;
    slug: string;
    timezone: string;
    _count: { leads: number; contacts: number; agents: number; workflows: number; integrations: number };
  }>;
  members: Array<{
    id: string;
    role: string;
    user: {
      id: string;
      email: string;
      fullName: string;
      isPlatformAdmin: boolean;
      lastLoginAt: string | null;
      deletedAt: string | null;
    };
  }>;
  invitations: Array<{
    id: string;
    email: string;
    role: string;
    status: string;
    expiresAt: string;
    createdAt: string;
  }>;
  supportTickets: Array<{
    id: string;
    subject: string;
    status: string;
    severity: string;
    createdAt: string;
    updatedAt: string;
  }>;
  featureFlags: Array<{
    id: string;
    key: string;
    enabled: boolean;
    description: string | null;
    organizationId: string | null;
  }>;
  adminNotes: Array<{
    id: string;
    content: string;
    createdAt: string;
    author: { email: string; fullName: string };
  }>;
  _count: {
    members: number;
    workspaces: number;
    leads: number;
    conversations: number;
    aiAgents: number;
    workflows: number;
    meetings: number;
    integrations: number;
    apiKeys: number;
  };
  aiUsage: {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    recentRecords: Array<{
      id: string;
      providerType: string;
      modelKey: string;
      inputTokens: number;
      outputTokens: number;
      estimatedCostUsd: number;
      createdAt: string;
    }>;
    creditAdjustments: Array<{
      id: string;
      deltaCredits: number;
      balanceBefore: number;
      balanceAfter: number;
      reason: string;
      createdAt: string;
      adminUser?: { email: string };
    }>;
  };
  /** Data categories this admin may see; denied categories are returned empty by the server. */
  access?: Record<'billing' | 'aiUsage' | 'integrations' | 'security' | 'users' | 'support', boolean>;
  integrations: Array<{
    id: string;
    workspaceId: string;
    provider: string;
    displayName: string;
    status: string;
    lastSyncedAt: string | null;
    lastError: string | null;
    webhookSecretVersion: number;
    accountEmail: string | null;
    oauthExpiresAt: string | null;
  }>;
  webhookFailures: Array<{
    id: string;
    provider: string;
    eventType: string | null;
    verified: boolean;
    error: string | null;
    createdAt: string;
  }>;
  activity: Array<{
    id: string;
    action: string;
    resource: string;
    createdAt: string;
    user?: { email: string; fullName: string } | null;
    details?: unknown;
  }>;
  security: {
    apiKeys: Array<{
      id: string;
      name: string;
      keyPrefix: string;
      scopes: string[];
      revokedAt: string | null;
      lastUsedAt: string | null;
    }>;
    securityEvents: Array<{
      id: string;
      action: string;
      resource: string;
      createdAt: string;
      user?: { email: string; fullName: string } | null;
      details?: unknown;
    }>;
  };
}
