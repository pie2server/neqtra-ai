import { PrismaClient, AIProviderType, OrgRole } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding Neqtra AI platform defaults...');

  // 1. Seed default subscription plans
  const plans = [
    {
      code: 'starter',
      name: 'Starter',
      description: 'Essential AI sales automation for solo founders and small teams.',
      monthlyPriceCents: 4900,
      yearlyPriceCents: 47000,
      maxWorkspaces: 1,
      maxAgents: 2,
      maxUsers: 5,
      maxActiveWorkflows: 5,
      monthlyExecutions: 1000,
      monthlyAiCredits: 1000,
      features: {
        unifiedInbox: true,
        basicAnalytics: true,
        approvalWorkflows: true,
        whiteLabel: false,
      },
    },
    {
      code: 'growth',
      name: 'Growth',
      description: 'Multi-workspace automation and integrations for scaling revenue teams.',
      monthlyPriceCents: 14900,
      yearlyPriceCents: 143000,
      maxWorkspaces: 5,
      maxAgents: 10,
      maxUsers: 15,
      maxActiveWorkflows: 25,
      monthlyExecutions: 10000,
      monthlyAiCredits: 10000,
      features: {
        unifiedInbox: true,
        advancedAnalytics: true,
        workflowBuilder: true,
        multiIntegrations: true,
        whiteLabel: false,
      },
    },
    {
      code: 'agency',
      name: 'Agency',
      description: 'Manage multiple client workspaces with white-label reporting and custom limits.',
      monthlyPriceCents: 39900,
      yearlyPriceCents: 383000,
      maxWorkspaces: 25,
      maxAgents: 50,
      maxUsers: 50,
      maxActiveWorkflows: 100,
      monthlyExecutions: 50000,
      monthlyAiCredits: 50000,
      features: {
        unifiedInbox: true,
        advancedAnalytics: true,
        workflowBuilder: true,
        multiIntegrations: true,
        whiteLabel: true,
        clientManagement: true,
      },
    },
    {
      code: 'enterprise',
      name: 'Enterprise',
      description: 'Custom limits, dedicated support, SSO, and bespoke integrations.',
      monthlyPriceCents: 99900,
      yearlyPriceCents: 999000,
      maxWorkspaces: 100,
      maxAgents: 250,
      maxUsers: 250,
      maxActiveWorkflows: 500,
      monthlyExecutions: 250000,
      monthlyAiCredits: 250000,
      features: {
        unifiedInbox: true,
        advancedAnalytics: true,
        workflowBuilder: true,
        multiIntegrations: true,
        whiteLabel: true,
        prioritySupport: true,
        customIntegrations: true,
      },
    },
  ];

  for (const plan of plans) {
    await prisma.plan.upsert({
      where: { code: plan.code },
      // Prices and limits are edited in the admin dashboard: seeding again must not undo that
      update: {},
      create: plan,
    });
  }

  // 2. Seed default AI providers and models
  const providers: Array<{
    type: AIProviderType;
    name: string;
    isDefault?: boolean;
    models: Array<{
      modelKey: string;
      displayName: string;
      contextWindow: number;
      inputCostPer1MTokens: number;
      outputCostPer1MTokens: number;
    }>;
  }> = [
    {
      type: AIProviderType.OPENAI,
      name: 'OpenAI',
      isDefault: true,
      models: [
        { modelKey: 'gpt-6-luna', displayName: 'GPT-6 Luna', contextWindow: 128000, inputCostPer1MTokens: 0.1, outputCostPer1MTokens: 0.5 },
        { modelKey: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', contextWindow: 128000, inputCostPer1MTokens: 2.0, outputCostPer1MTokens: 10.0 },
      ],
    },
    {
      type: AIProviderType.GEMINI,
      name: 'Google Gemini',
      models: [
        { modelKey: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', contextWindow: 1000000, inputCostPer1MTokens: 1.5, outputCostPer1MTokens: 7.5 },
        { modelKey: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite', contextWindow: 1000000, inputCostPer1MTokens: 0.3, outputCostPer1MTokens: 2.5 },
      ],
    },
    {
      type: AIProviderType.ANTHROPIC,
      name: 'Anthropic',
      models: [
        { modelKey: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', contextWindow: 1000000, inputCostPer1MTokens: 4.0, outputCostPer1MTokens: 20.0 },
        { modelKey: 'claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5', contextWindow: 1000000, inputCostPer1MTokens: 2.0, outputCostPer1MTokens: 10.0 },
        { modelKey: 'claude-haiku-5-5', displayName: 'Claude Haiku 5.5', contextWindow: 1000000, inputCostPer1MTokens: 0.1, outputCostPer1MTokens: 0.5 },
      ],
    },
    {
      type: AIProviderType.OLLAMA,
      name: 'Ollama (Local)',
      models: [
        { modelKey: 'llama3.2', displayName: 'Llama 3.2 (Local)', contextWindow: 128000, inputCostPer1MTokens: 0, outputCostPer1MTokens: 0 },
      ],
    },
  ];

  for (const p of providers) {
    let provider = await prisma.aIProvider.findFirst({
      where: { organizationId: null, type: p.type },
    });
    if (provider) {
      provider = await prisma.aIProvider.update({
        where: { id: provider.id },
        data: { name: p.name, isDefault: Boolean(p.isDefault) },
      });
    } else {
      provider = await prisma.aIProvider.create({
        data: { organizationId: null, type: p.type, name: p.name, isDefault: Boolean(p.isDefault) },
      });
    }

    // Models that the provider has retired or is about to
    await prisma.aIModel.updateMany({
      where: { providerId: provider.id, modelKey: { notIn: p.models.map((m) => m.modelKey) } },
      data: { isEnabled: false },
    });
    for (const m of p.models) {
      await prisma.aIModel.upsert({
        where: { providerId_modelKey: { providerId: provider.id, modelKey: m.modelKey } },
        update: m,
        create: { ...m, providerId: provider.id },
      });
    }
  }

  // 2b. Seed allowlisted AI Tools registry
  const aiTools = [
    { key: 'get_lead_details', name: 'Get Lead Details', description: 'Retrieve tenant-scoped lead and contact profile.', requiredPermission: 'leads:read', requiresApproval: false },
    { key: 'update_lead_status', name: 'Update Lead Status', description: 'Update lead status or pipeline stage.', requiredPermission: 'leads:write', requiresApproval: false },
    { key: 'add_lead_note', name: 'Add Lead Note', description: 'Append an internal note to a lead record.', requiredPermission: 'leads:write', requiresApproval: false },
    { key: 'assign_conversation', name: 'Assign Conversation', description: 'Assign a conversation to a sales team member.', requiredPermission: 'inbox:assign', requiresApproval: false },
    { key: 'create_followup_task', name: 'Create Follow-up Task', description: 'Schedule a follow-up reminder for a lead.', requiredPermission: 'leads:write', requiresApproval: false },
    { key: 'search_knowledge', name: 'Search Approved Knowledge', description: 'Retrieve relevant chunks from tenant RAG knowledge base.', requiredPermission: 'knowledge:read', requiresApproval: false },
    { key: 'check_calendar_availability', name: 'Check Calendar Availability', description: 'Check connected calendar provider free slots.', requiredPermission: 'meetings:read', requiresApproval: false },
    { key: 'create_meeting', name: 'Create Meeting', description: 'Book a verified calendar meeting (requires connected calendar).', requiredPermission: 'meetings:write', requiresApproval: true },
    { key: 'send_email', name: 'Send Email', description: 'Dispatch an outbound email via connected channel.', requiredPermission: 'inbox:reply', requiresApproval: true },
    { key: 'escalate_conversation', name: 'Escalate Conversation', description: 'Escalate conversation to human sales manager.', requiredPermission: 'inbox:reply', requiresApproval: false },
  ];

  for (const t of aiTools) {
    await prisma.aITool.upsert({
      where: { key: t.key },
      update: { name: t.name, description: t.description, requiredPermission: t.requiredPermission, requiresApproval: t.requiresApproval },
      create: {
        ...t,
        inputSchema: { type: 'object', additionalProperties: true },
        outputSchema: { type: 'object', additionalProperties: true },
      },
    });
  }

  // 3. Seed Roles
  const roleDescriptions: Record<OrgRole, string> = {
    ORG_OWNER: 'Full administrative and billing control over the organization',
    AGENCY_ADMIN: 'Manage multiple client workspaces, agents, and team permissions',
    SALES_MANAGER: 'Manage sales reps, review and approve AI replies, view analytics',
    SALES_REP: 'Manage assigned leads, conversations, and meeting bookings',
    VIEWER: 'Read-only access to dashboards and reports',
  };

  for (const [role, description] of Object.entries(roleDescriptions)) {
    await prisma.role.upsert({
      where: { name: role as OrgRole },
      update: { description },
      create: { name: role as OrgRole, description },
    });
  }

  console.log('Seed complete.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
