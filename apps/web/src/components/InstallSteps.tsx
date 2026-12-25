import { isAndroid, isInstalled, isIphone, useInstall } from '../lib/phone-app';
import { Button } from './ui/Button';

const STEPS = {
  iphone: [
    'Open this page in Safari.',
    'Tap the Share button (a square with an arrow pointing up). It may be behind the ⋯ button.',
    'Tap “Add to Home Screen”, then “Add”.',
    'Open Neqtra from your home screen and sign in.',
  ],
  android: [
    'Open this page in Chrome.',
    'Tap the ⋮ menu at the top right.',
    'Tap “Add to Home screen”, then “Install”.',
    'Open Neqtra from your home screen.',
  ],
  computer: [
    'Chrome or Edge: click the install icon at the right end of the address bar.',
    'Safari on a Mac: choose File, then “Add to Dock”.',
  ],
};

/** How to install on the device that is showing this. */
export function InstallSteps() {
  const { prompt } = useInstall();
  if (isInstalled()) {
    return <p className="text-sm text-[#047857]">You’re using the installed app.</p>;
  }
  if (prompt) {
    return (
      <Button
        onClick={async () => {
          await prompt.prompt();
          // The browser lets each offer be used once
          useInstall.setState({ prompt: null });
        }}
      >
        Install Neqtra
      </Button>
    );
  }
  const steps = STEPS[isIphone ? 'iphone' : isAndroid ? 'android' : 'computer'];
  return (
    <ol className="list-decimal pl-5 space-y-2 text-sm text-[#374151]">
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}
