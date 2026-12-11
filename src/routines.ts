import { number, record, rest, str, type Data, type Machine } from './engine'
import { button, dialog, el, errorText, field, input, picker } from './ui'

export const schedules: [string, string][] = [
  ['once', 'Once'], ['day', 'Every day'], ['weekdays', 'Weekdays'], ['week', 'Weekly'], ['hours', 'Every N hours']
]

export function scheduleRule(repeat: string, time: string, weekday: string, hours: string): string | null {
  if (repeat === 'once') return null
  if (repeat === 'hours') {
    const interval = Number(hours)
    if (!Number.isInteger(interval) || interval < 1 || interval > 168) throw new Error('Enter an interval from 1 to 168 hours.')
    return `${interval}h`
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Enter a time in HH:MM.')
  const [hour, minute] = time.split(':').map(Number)
  return `${minute} ${hour} * * ${repeat === 'weekdays' ? '1-5' : repeat === 'week' ? weekday : '*'}`
}

export function repeatFields(initial = 'once') {
  let repeat = initial
  let weekday = '1'
  const time = input('HH:MM', '08:30')
  const hours = input('Hours', '4')
  hours.type = 'number'
  hours.min = '1'
  hours.max = '168'
  const timeField = field('Time on the agent’s machine', time)
  const hoursField = field('Hours between runs', hours)
  const dayField = field('Day', picker('Day', [['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'],
    ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday'], ['0', 'Sunday']], weekday, next => { weekday = next }))
  const root = el('div', 'repeat-fields')
  const display = () => {
    timeField.hidden = repeat === 'once' || repeat === 'hours'
    dayField.hidden = repeat !== 'week'
    hoursField.hidden = repeat !== 'hours'
  }
  root.append(field('Repeat', picker('Repeat', schedules, initial, next => { repeat = next; display() })),
    timeField, dayField, hoursField)
  display()
  return { root, rule: () => scheduleRule(repeat, time.value, weekday, hours.value) }
}

export async function createAssignment(machine: Machine, profile: string, text: string, schedule: string | null, key: string) {
  const title = text.replace(/\s+/g, ' ').slice(0, 84)
  if (schedule) {
    return rest(machine, '/api/cron/jobs', profile, 'POST', { name: title, prompt: text, deliver: 'bot-chat', schedule })
  }
  return rest(machine, '/api/plugins/kanban/tasks', 'default', 'POST', {
    title, body: text, assignee: profile, idempotency_key: key
  })
}

export function routineEditor(machine: Machine, profile: string, job: Data, changed: () => void) {
  const id = str(job.id)
  if (!/^[\w-]+$/.test(id)) return
  const path = '/api/cron/jobs/' + id
  const status = el('p', 'muted')
  const title = input('', str(job.name))
  const prompt = el('textarea')
  prompt.value = str(job.prompt)
  const schedule = input('Cron expression or interval', str(recordSchedule(job), str(job.schedule_display)))
  const actions = el('div', 'row form-actions')
  const root = dialog('Edit routine', [
    field('Name', title), field('Task', prompt), field('Schedule', schedule), status, actions
  ])
  let pending = false
  async function update(method: string, suffix = '', body?: Data) {
    if (pending) return
    pending = true
    try { await rest(machine, path + suffix, profile, method, body); root.close(); changed() }
    catch (error) { status.textContent = errorText(error) }
    finally { pending = false }
  }
  actions.append(
    button(job.enabled === false ? 'Resume' : 'Pause', () => {
      void update('PATCH', '', { enabled: job.enabled === false })
    }),
    button('Delete', () => {
      if (actions.dataset.confirm === 'true') void update('DELETE')
      else {
        actions.dataset.confirm = 'true'
        status.textContent = 'Choose Delete again to remove this routine.'
      }
    }),
    button('Save', () => void update('PATCH', '', { name: title.value.trim(), prompt: prompt.value, schedule: schedule.value.trim() }), 'primary')
  )
}

export function occurrences(job: Data, start: Date, end: Date) {
  if (job.enabled === false) return []
  const next = typeof job.next_run_at === 'number' ? new Date(job.next_run_at * 1000) : new Date(str(job.next_run_at))
  if (Number.isNaN(next.getTime()) || next >= end) return []
  const schedule = record(job.schedule)
  const expr = str(schedule.expr, str(job.schedule))
  const times: Date[] = []
  const minutes = number(schedule.minutes)
  const weekday = /^\d+ \d+ \* \* (\*|1-5|[0-6])$/.exec(expr)?.[1]
  const remaining = (job.repeat ?? null) === null ? Infinity : number(job.repeat)
  if (next >= start) times.push(next)
  if (remaining === 1) return times
  if (minutes > 0) {
    const interval = minutes * 60_000
    let nextTime = next.getTime() + Math.max(1, Math.ceil((start.getTime() - next.getTime()) / interval)) * interval
    while (nextTime < end.getTime() && times.length < Math.min(168, remaining)) {
      times.push(new Date(nextTime)); nextTime += interval
    }
  } else if (weekday) {
    const date = new Date(next)
    for (let day = 0; day < 15 && times.length < remaining; day++) {
      date.setDate(date.getDate() + (weekday.length === 1 && weekday !== '*' ? 7 : 1))
      if (date >= end) break
      if (date >= start && (weekday !== '1-5' || (date.getDay() > 0 && date.getDay() < 6))) {
        times.push(new Date(date))
      }
    }
  }
  return times
}

function recordSchedule(job: Data) {
  if (job.schedule && typeof job.schedule === 'object') return (job.schedule as Data).expr
  return job.schedule
}
