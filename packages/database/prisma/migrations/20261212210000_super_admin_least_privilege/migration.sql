-- Least-privilege default for platform admin permissions (was ARRAY['*']).
ALTER TABLE "User" ALTER COLUMN "adminPermissions" SET DEFAULT ARRAY[]::TEXT[];

-- Non-admin users inherited '*' from the previous default. It is inert while
-- isPlatformAdmin = false, but would grant full admin on promotion. Clear it.
-- Existing platform admins are left untouched; review them manually (see report).
UPDATE "User" SET "adminPermissions" = ARRAY[]::TEXT[]
WHERE "isPlatformAdmin" = false AND "adminPermissions" <> ARRAY[]::TEXT[];

-- Access tokens issued at or before this instant are rejected (admin "revoke sessions").
ALTER TABLE "User" ADD COLUMN "sessionsRevokedAt" TIMESTAMP(3);
