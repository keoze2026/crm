import { describe, expect, it } from 'vitest'
import type { AttendanceDay, StaffAttendanceRow, StaffMember } from '../types'
import { buildDayViews } from './attendanceDay'
import { buildTeam, clockLabel, clockMinutes, countTeam, initialsOf, lateLabel, teamState } from './teamToday'

const dep = (id: number, name: string) => ({ id, name })
const person = (
  id: number,
  opts: Partial<Pick<StaffMember, 'name' | 'status' | 'expected_login' | 'departments'>> = {},
): StaffMember => ({
  id, name: opts.name ?? `P${id}`, departments: opts.departments ?? [], attendance_user_id: null,
  status: opts.status ?? 'active', expected_login: opts.expected_login === undefined ? '09:00' : opts.expected_login,
  expected_logout: null, sort_order: id, created_at: '', updated_at: '',
})
const row = (staff_id: number, login: string | null, logout: string | null, status = ''): StaffAttendanceRow => ({
  id: staff_id, source: 'manual', edited: false, staff_id, staff_name: '', work_date: '2026-12-17',
  login_at: login, logout_at: logout, break_min: 0, status, note: '', on_leave: false,
})
const views = (people: StaffMember[], rows: StaffAttendanceRow[], leave: number[] = []) =>
  buildDayViews(people, rows, new Map<number, AttendanceDay>(), new Set(leave), new Set())

describe('teamState', () => {
  // 10:30 in the org's clock.
  const now = 10 * 60 + 30
  const one = (p: StaffMember, r: StaffAttendanceRow | null, leave: number[] = []) => views([p], r ? [r] : [], leave)[0]

  it('splits the people at work into still in, on a break and gone home', () => {
    expect(teamState(one(person(1), row(1, '09:00', null)), false, now)).toBe('in')
    expect(teamState(one(person(1), row(1, '09:00', null)), true, now)).toBe('break')
    expect(teamState(one(person(1), row(1, '09:00', '10:00')), false, now)).toBe('out')
    expect(teamState(one(person(1), row(1, '09:00', null, 'half day')), false, now)).toBe('in')
  })
  it('excuses leave: the Leaves sheet, a leave or holiday status, or the Staff page status', () => {
    expect(teamState(one(person(1), null, [1]), false, now)).toBe('leave')
    expect(teamState(one(person(1), row(1, null, null, 'leave')), false, now)).toBe('leave')
    expect(teamState(one(person(1), row(1, null, null, 'holiday')), false, now)).toBe('leave')
    expect(teamState(one(person(1, { status: 'leave' }), null), false, now)).toBe('leave')
  })
  it('calls nobody absent before their start time', () => {
    expect(teamState(one(person(1, { expected_login: '11:00' }), null), false, now)).toBe('due')
    expect(teamState(one(person(1, { expected_login: '21:00' }), null), false, now)).toBe('due')
    // Past their start, or with no start set, no login is absent.
    expect(teamState(one(person(1, { expected_login: '09:00' }), null), false, now)).toBe('absent')
    expect(teamState(one(person(1, { expected_login: null }), null), false, now)).toBe('absent')
    // Not today: nobody is due later.
    expect(teamState(one(person(1, { expected_login: '11:00' }), null), false, null)).toBe('absent')
  })
  it('takes an absent keyed in by hand at its word', () => {
    expect(teamState(one(person(1, { expected_login: '11:00' }), row(1, null, null, 'absent')), false, now)).toBe('absent')
  })
})

describe('buildTeam', () => {
  const A = dep(1, 'Camps & Flow')
  const B = dep(2, 'Forwarding')
  const people = [
    person(1, { name: 'Ann Lee', departments: [A] }), // in, 12m late
    person(2, { name: 'Bob Ray', departments: [A, B] }), // in, on time
    person(3, { name: 'Cy Fox', departments: [B] }), // absent
    person(4, { name: 'Di Kay', departments: [B], expected_login: '12:00' }), // due later
    person(5, { name: 'Ed Moe', departments: [] }), // on leave (Leaves sheet)
    person(6, { name: 'Flo Ng', departments: [A], status: 'inactive' }), // gone: not expected
    person(7, { name: 'Gus Oh', departments: [A], status: 'inactive' }), // inactive but worked
  ]
  const rows = [row(1, '09:12', null), row(2, '08:58', null), row(7, '09:00', '10:00')]
  const team = buildTeam(views(people, rows, [5]), (d) => d.person.id === 2, 10 * 60 + 30, [2, 1])

  it('counts everyone once, leaves the inactive out unless they worked', () => {
    expect(team.people.map((p) => p.name)).toEqual(['Ann Lee', 'Bob Ray', 'Gus Oh', 'Di Kay', 'Cy Fox', 'Ed Moe'])
    expect(team.counts).toMatchObject({ in: 1, break: 1, out: 1, due: 1, absent: 1, leave: 1, clockedIn: 3, expected: 5, late: 1 })
    expect(team.people.find((p) => p.name === 'Ann Lee')?.lateMin).toBe(12)
  })
  it('splits by department in the Staff page order, someone in two bands in both, no department last', () => {
    expect(team.departments.map((d) => d.name)).toEqual(['Forwarding', 'Camps & Flow', 'No department'])
    const fwd = team.departments[0]
    expect(fwd.people.map((p) => p.name)).toEqual(['Bob Ray', 'Di Kay', 'Cy Fox'])
    expect(fwd.counts).toMatchObject({ clockedIn: 1, expected: 3, due: 1, absent: 1 })
    expect(team.departments[1].counts).toMatchObject({ clockedIn: 3, expected: 3, late: 1 })
    expect(team.departments[2].counts).toMatchObject({ leave: 1, expected: 0 })
  })
  it('orders unknown departments by name after the known ones', () => {
    const t = buildTeam(views([person(1, { departments: [dep(9, 'Zeta')] }), person(2, { departments: [dep(8, 'Alpha')] })], []), () => false, null)
    expect(t.departments.map((d) => d.name)).toEqual(['Alpha', 'Zeta'])
  })
})

describe('formatting', () => {
  it('reads clock times', () => {
    expect(clockMinutes('09:05')).toBe(545)
    expect(clockMinutes('24:00')).toBeNull()
    expect(clockMinutes(null)).toBeNull()
    expect(clockLabel('09:05')).toBe('9:05 AM')
    expect(clockLabel('00:30')).toBe('12:30 AM')
    expect(clockLabel('13:00')).toBe('1:00 PM')
  })
  it('prints lateness and initials', () => {
    expect(lateLabel(25)).toBe('25m')
    expect(lateLabel(65)).toBe('1h 05m')
    expect(initialsOf('Sophia Manouchka')).toBe('SM')
    expect(initialsOf('Armando de la Esai')).toBe('AE')
    expect(initialsOf('Bitcoin')).toBe('BI')
  })
  it('counts an empty team as zeros', () => {
    expect(countTeam([])).toMatchObject({ clockedIn: 0, expected: 0, late: 0 })
  })
})
