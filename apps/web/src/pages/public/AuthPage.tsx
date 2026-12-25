import { useLocation } from 'react-router-dom';
import { LiquidAuth } from '../../components/auth/LiquidAuth';
import { LoginForm } from './LoginPage';
import { RegisterForm } from './RegisterPage';

/** /login and /register share this page, so the card can move from one to the other. */
export function AuthPage() {
  const mode = useLocation().pathname.startsWith('/register') ? 'register' : 'login';
  return <LiquidAuth mode={mode} login={<LoginForm active={mode === 'login'} />} register={<RegisterForm />} />;
}
