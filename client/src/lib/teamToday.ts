// Team today on the Dashboard: where everybody on the roster stands right now, overall and
// department by department.
//
// It reads the Attendance page's own day (buildDayViews over the staff roster, the day's
// attendance sheet, its leave days and the bot's roster), so the two pages cannot disagree
// about who is in, late or on leave. On top of that day it settles two things a headcount
// for RIGHT NOW needs and the day sheet leaves open:
//
//   - somebody marked Inactive on the Staff page is not on the job, so they are not expected
//     and never counted absent — unless they clocked in today after all;
//   - somebody with no login whose expected start is still ahead of the clock is "due later",
//     not absent. With no start time set, or once it has passed, no login is absent.
//
// A Staff-page status of "leave" counts as on leave for anybody not at work, like a Leaves
// sheet entry does.
import { AT_WORK, type DayView } from './attendanceDay'

/**
 * Where one person stands. `in` is clocked in and still there, `out` clocked in and gone
 * home, `break` clocked in and on a break right now.
 */
export type TeamState = 'in' | 'break' | 'out' | 'due' | 'absent' | 'leave'

/** The order people are listed in: at work first, then the ones who aren't. */
export const TEAM_STATES: TeamState[] = ['in', 'break', 'out', 'due', 'absent', 'leave']

export interface TeamPerson {
  id: number
  name: string
  state: TeamState
  /** Minutes late in against their expected start; null when not late (or not judged). */
  lateMin: number | null
  /** "HH:MM" in the org's clock, as the day sheet has them. */
  login: string | null
  logout: string | null
  expectedLogin: string | null
  departments: { id: number; name: string }[]
}

export interface TeamCounts {
  in: number
  break: number
  out: number
  due: number
  absent: number
  leave: number
  /** Clocked in today: in + break + out. */
  clockedIn: number
  /** Everyone expected today: clocked in + due later + absent (leave is excused). */
  expected: number
  late: number
}

export interface TeamDepartment {
  /** null = the people in no department. */
  id: number | null
  name: string
  people: TeamPerson[]
  counts: TeamCounts
}

/** Minutes since midnight of an "HH:MM" clock time; null when it isn't one. */
export function clockMinutes(hhmm: string | null): number | null {
  if (!hhmm) return null
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h < 24 && min < 60 ? h * 60 + min : null
}

/**
 * Where one person stands, from their day. `nowMin` is the org's clock in minutes since
 * midnight, or null when the day isn't today (then nobody is "due later").
 */
export function teamState(d: DayView, onBreak: boolean, nowMin: number | null): TeamState {
  if (AT_WORK.includes(d.status)) {
    if (d.logout) return 'out'
    return onBreak ? 'break' : 'in'
  }
  if (d.onLeave || d.status === 'leave' || d.status === 'holiday' || d.person.status === 'leave') return 'leave'
  // An "absent" keyed in by hand is the day, whatever the clock says.
  if (d.statusSet) return 'absent'
  const start = clockMinutes(d.person.expected_login)
  if (!d.login && nowMin !== null && start !== null && nowMin < start) return 'due'
  return 'absent'
}

export function countTeam(people: TeamPerson[]): TeamCounts {
  const c: TeamCounts = { in: 0, break: 0, out: 0, due: 0, absent: 0, leave: 0, clockedIn: 0, expected: 0, late: 0 }
  for (const p of people) {
    c[p.state] += 1
    if ((p.lateMin ?? 0) > 0) c.late += 1
  }
  c.clockedIn = c.in + c.break + c.out
  c.expected = c.clockedIn + c.due + c.absent
  return c
}

const byStateThenName = (a: TeamPerson, b: TeamPerson) =>
  TEAM_STATES.indexOf(a.state) - TEAM_STATES.indexOf(b.state) || a.name.localeCompare(b.name)

/**
 * The team from the day sheet's views: everyone on the job, their state, the totals, and the
 * same split by department. A person in two departments is in both bands but counted once in
 * the totals. Bands follow `order` (department ids, the Staff page's order) where given, then
 * the rest by name; "No department" comes last; a band with nobody in it is left out.
 */
export function buildTeam(
  days: DayView[],
  onBreak: (d: DayView) => boolean,
  nowMin: number | null,
  order: number[] = [],
): { people: TeamPerson[]; counts: TeamCounts; departments: TeamDepartment[] } {
  const people: TeamPerson[] = []
  for (const d of days) {
    const state = teamState(d, onBreak(d), nowMin)
    const atWork = state === 'in' || state === 'break' || state === 'out'
    if (d.person.status === 'inactive' && !atWork) continue
    people.push({
      id: d.person.id,
      name: d.person.name.trim() || `Staff ${d.person.id}`,
      state,
      lateMin: atWork && (d.lateMin ?? 0) > 0 ? d.lateMin : null,
      login: d.login,
      logout: d.logout,
      expectedLogin: d.person.expected_login,
      departments: d.person.departments,
    })
  }
  people.sort(byStateThenName)

  const groups = new Map<number | null, TeamDepartment>()
  for (const p of people) {
    const bands = p.departments.length ? p.departments : [{ id: null, name: 'No department' }]
    for (const dep of bands) {
      const g = groups.get(dep.id) ?? { id: dep.id, name: dep.name, people: [], counts: countTeam([]) }
      g.people.push(p)
      groups.set(dep.id, g)
    }
  }
  const rank = (id: number | null) => {
    if (id === null) return Number.MAX_SAFE_INTEGER
    const i = order.indexOf(id)
    return i === -1 ? order.length : i
  }
  const departments = [...groups.values()]
    .map((g) => ({ ...g, counts: countTeam(g.people) }))
    .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name))

  return { people, counts: countTeam(people), departments }
}

/** Initials for an avatar: "Jane Doe" → "JD", "Bitcoin" → "BI". */
export function initialsOf(name: string): string {
  const words = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase()
  return (words[0] ?? '?').slice(0, 2).toUpperCase()
}

/** "9:04 AM" from a day sheet's "09:04". */
export function clockLabel(hhmm: string | null): string | null {
  const m = clockMinutes(hhmm)
  if (m === null) return null
  const h = Math.floor(m / 60)
  const min = m % 60
  return `${h % 12 === 0 ? 12 : h % 12}:${String(min).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** "25m", "1h 05m" — how late. */
export function lateLabel(min: number): string {
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`
}
