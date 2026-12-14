import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface AdminContextState {
  selectedTenantOrgId: string | null;
  selectedTenantOrgName: string | null;
  setSelectedTenantOrg: (org: { id: string; name: string } | null) => void;
}

export const useAdminContextStore = create<AdminContextState>()(
  persist(
    (set) => ({
      selectedTenantOrgId: null,
      selectedTenantOrgName: null,
      setSelectedTenantOrg: (org) =>
        set({
          selectedTenantOrgId: org?.id ?? null,
          selectedTenantOrgName: org?.name ?? null,
        }),
    }),
    {
      name: 'neqtra-admin-context',
    }
  )
);
