import { useEffect } from 'react';
import { BarChart3, CalendarDays, Users, Home, ShieldCheck, UserRound } from 'lucide-react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Avatar } from './Avatar';
import { TrainingLeadPopup } from './TrainingLeadPopup';

const navItems = [
  { to: '/', label: 'Главная', icon: Home },
  { to: '/games', label: 'Турниры', icon: CalendarDays },
  { to: '/rating', label: 'Рейтинг', icon: BarChart3 },
  { to: '/community', label: 'Клуб', icon: Users },
  { to: '/profile', label: 'Профиль', icon: UserRound }
];

export function AppShell() {
  const { user } = useAuth();
  const location = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [location.pathname]);
  const adminMode = location.pathname.startsWith('/admin');
  const gamesMode = location.pathname.startsWith('/games');

  if (adminMode) return <Outlet />;
  return (
    <div className={`app-shell ${gamesMode ? 'app-shell-games' : ''}`}>
      <header className="brand-header">
        <NavLink to="/" className="club-logo"><img src="/kk.svg" alt="" />Коннекторы</NavLink>
        <div className="header-actions">
          {user?.role === 'ADMIN' && <NavLink className="admin-shortcut" to="/admin" aria-label="Админка"><ShieldCheck size={19} /></NavLink>}
          {user && <NavLink className="header-profile-link" to="/profile" aria-label="Открыть профиль"><Avatar firstName={user.firstName} lastName={user.lastName} photoUrl={user.photoUrl} /></NavLink>}
        </div>
      </header>
      <main className="app-content"><Outlet /></main>
      <TrainingLeadPopup />
      <nav className="bottom-nav" aria-label="Основное меню">
        {navItems.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => isActive ? 'active' : ''}>
            <Icon size={22} strokeWidth={1.9} /><span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
