import { ChangePasswordCard } from '../../components/settings/ChangePasswordCard';
import { SessionsCard, TwoFactorCard } from '../../components/settings/SecurityCards';

/** The admin's own sign-in. Admins without a business of their own can't open the customer settings. */
export function AdminAccountPage() {
  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">Your sign-in</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">This is about your own account, not a customer’s.</p>
      </div>
      <TwoFactorCard />
      <ChangePasswordCard />
      <SessionsCard />
    </div>
  );
}
