// Lucide icons (the set shadcn/ui uses), looked up by the short names used across the app.
import {
  ArrowRight, ArrowUpRight, Bell, Building2, CalendarDays, ChartColumn, Check, ChevronLeft, ChevronRight, Clock, Eye, EyeOff,
  FileText, FlaskConical, Inbox, LayoutDashboard, List, Menu, MessageSquare, Pill, Plus, Settings, ShieldCheck, Stethoscope,
  TrendingDown, TrendingUp, UserRound, UsersRound, Wallet, X,
} from 'lucide-react'

const ICONS = {
  grid: LayoutDashboard, calendar: CalendarDays, user: UserRound, users: UsersRound, steth: Stethoscope, money: Wallet,
  shield: ShieldCheck, pill: Pill, flask: FlaskConical, chart: ChartColumn, building: Building2, inbox: Inbox, list: List,
  message: MessageSquare, gear: Settings, clock: Clock, file: FileText, plus: Plus, menu: Menu, bell: Bell, check: Check,
  close: X, left: ChevronLeft, right: ChevronRight, arrow: ArrowRight, out: ArrowUpRight, eye: Eye, eyeOff: EyeOff,
  up: TrendingUp, down: TrendingDown,
}

export function Icon({ name, className = 'size-4 shrink-0' }) {
  const Glyph = ICONS[name] ?? LayoutDashboard
  return <Glyph className={className} strokeWidth={1.75} aria-hidden="true" />
}
