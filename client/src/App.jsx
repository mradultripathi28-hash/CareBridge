import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useAuth, homeFor } from './auth.jsx'
import NotificationBell from './NotificationBell.jsx'
import Assistant from './Assistant.jsx'
import VideoRoom from './pages/VideoRoom.jsx'
import Home from './pages/Home.jsx'
import Doctors from './pages/Doctors.jsx'
import { Login, Register, ForgotPassword, ResetPassword } from './pages/AuthPages.jsx'
import Book from './pages/Book.jsx'
import PrivacyNotice from './pages/PrivacyNotice.jsx'
import { TwoStep } from './pages/TwoStep.jsx'
import PatientDashboard from './pages/PatientDashboard.jsx'
import DoctorDashboard from './pages/DoctorDashboard.jsx'
import AdminDashboard from './pages/AdminDashboard.jsx'
import { LabDashboard, PharmacyDashboard } from './pages/AdminPhase4.jsx'

// Role-based route guard.
function RequireRole({ roles }) {
  const { user, loading } = useAuth()
  const loc = useLocation()
  if (loading) return <p className="py-20 text-center text-gray-500">Loading…</p>
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />
  return <Outlet />
}

function Layout() {
  const { user, logout } = useAuth()
  const nav = useNavigate()
  const link = ({ isActive }) => `rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-white/20' : 'hover:bg-white/10'}`
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="skip-link">Skip to main content</a>
      <header className="bg-brand-dark text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <Link to="/" className="text-lg font-extrabold tracking-wide">CareBridge</Link>
          <nav className="flex flex-wrap items-center gap-1">
            <NavLink to="/" end className={link}>Home</NavLink>
            <NavLink to="/doctors" className={link}>Doctors</NavLink>
            {(!user || user.role === 'patient') && <NavLink to="/book" className={link}>Book Appointment</NavLink>}
            {user ? (
              <>
                <NavLink to={homeFor(user.role)} className={link}>Dashboard</NavLink>
                <NotificationBell />
                <span className="hidden px-2 text-sm text-white/70 sm:inline">{user.name}</span>
                <button className="rounded-md bg-white/15 px-3 py-1.5 text-sm font-medium hover:bg-white/25"
                  onClick={() => { logout(); nav('/') }}>Sign out</button>
              </>
            ) : (
              <>
                <NavLink to="/login" className={link}>Sign in</NavLink>
                <Link to="/register" className="rounded-md bg-white px-3 py-1.5 text-sm font-semibold text-brand-dark">Register</Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 focus:outline-none"><Outlet /></main>
      <footer className="border-t border-gray-200 py-5 text-center text-xs text-gray-500">
        CareBridge — In an emergency, call 112 or your local emergency number. · <Link className="underline" to="/privacy">Privacy notice</Link>
      </footer>
      <Assistant />
    </div>
  )
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Home />} />
        <Route path="/doctors" element={<Doctors />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/book" element={<Book />} />
        <Route path="/privacy" element={<PrivacyNotice />} />
        <Route element={<RequireRole roles={['patient']} />}><Route path="/patient" element={<PatientDashboard />} /></Route>
        <Route element={<RequireRole roles={['patient', 'doctor']} />}><Route path="/video/:id" element={<VideoRoom />} /></Route>
        <Route element={<RequireRole roles={['doctor']} />}><Route path="/doctor" element={<DoctorDashboard />} /></Route>
        <Route element={<RequireRole roles={['admin']} />}><Route path="/admin" element={<AdminDashboard />} /></Route>
        <Route element={<RequireRole roles={['lab']} />}><Route path="/lab" element={<LabDashboard />} /></Route>
        <Route element={<RequireRole roles={['pharmacist']} />}><Route path="/pharmacy" element={<PharmacyDashboard />} /></Route>
        <Route element={<RequireRole roles={['patient', 'doctor', 'admin', 'lab', 'pharmacist']} />}><Route path="/security" element={<div className="mx-auto max-w-xl space-y-4"><h1 className="text-2xl font-bold text-brand-dark">Security</h1><TwoStep /></div>} /></Route>
        <Route path="*" element={<p className="py-20 text-center text-gray-500">Page not found.</p>} />
      </Route>
    </Routes>
  )
}
