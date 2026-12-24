-- Databases that ran the original voice_phase1 migration have its table under the old name
-- "PhoneNumber", which smart_dialer_foundation (next) needs. Does nothing on a new database.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'PhoneNumber' AND column_name = 'e164'
  ) THEN
    ALTER TABLE "PhoneNumber" RENAME TO "VoicePhoneNumber";
    ALTER TABLE "VoicePhoneNumber" RENAME CONSTRAINT "PhoneNumber_pkey" TO "VoicePhoneNumber_pkey";
    ALTER TABLE "VoicePhoneNumber" RENAME CONSTRAINT "PhoneNumber_organizationId_fkey" TO "VoicePhoneNumber_organizationId_fkey";
    ALTER INDEX "PhoneNumber_organizationId_workspaceId_idx" RENAME TO "VoicePhoneNumber_organizationId_workspaceId_idx";
    ALTER INDEX "PhoneNumber_provider_e164_key" RENAME TO "VoicePhoneNumber_provider_e164_key";
  END IF;
END $$;
