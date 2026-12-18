/**
 * Password rules (D7), shared by register, reset and change: at least 8 characters (the schema
 * enforces 8–128), not a common password, not the email's name, not one repeated character.
 * No composition rules. The list is bundled: no external service sees a password.
 */
const COMMON = new Set(
  `password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword passwort motdepasse contraseña
12345678 123456789 1234567890 0123456789 87654321 98765432 11111111 00000000 12341234 12121212 11223344 123123123
qwertyui qwertyuiop qwerty123 qwerty12 1q2w3e4r 1q2w3e4r5t q1w2e3r4 qazwsxedc zaq12wsx asdfghjk asdfghjkl zxcvbnm1
iloveyou iloveyou1 sunshine princess football baseball basketball superman batman123 starwars whatever trustno1
letmein1 letmein123 welcome1 welcome123 admin123 administrator changeme changeme1 default1 monkey123 dragon123
abc12345 abcd1234 abcdefgh aa123456 a1234567 1234qwer qwer1234 master123 shadow123 michael1 jennifer computer
internet freedom1 mustang1 liverpool chelsea1 arsenal1 pokemon1 minecraft fortnite1 secret123 test1234 testtest
guest123 login123 access14 hello123 helloworld lovely123 samsung1 google123 facebook1 linkedin1 neqtra123`
    .split(/\s+/)
    .filter(Boolean)
);

/** Returns a user-facing reason the password is refused, or null if it is acceptable. */
export function passwordProblem(password: string, email?: string | null): string | null {
  const lower = password.toLowerCase();
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (COMMON.has(lower)) return 'This password is too common. Choose something harder to guess.';
  if (/^(.)\1+$/.test(password)) return 'This password is too easy to guess. Choose something harder.';
  const name = (email ?? '').split('@')[0]?.toLowerCase() ?? '';
  if (name.length >= 3 && lower.includes(name)) return 'Your password must not contain your email address.';
  return null;
}
