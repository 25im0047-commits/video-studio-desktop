import type { Task } from '../main/agent'

export type LiveTask = Task & { phaseFloor?: number }

// Retain evidence of earlier stages across message changes and queue snapshots.
// The running clock belongs to this job, never to a mounted chat or to a project.
export function trackTask(task: Task, previous?: LiveTask, streamLength = 0, now = Date.now()): LiveTask {
  if (task.status !== 'running') return task
  const prior = previous?.id === task.id && previous.status === 'running' ? previous : undefined
  const phase = /Audio Studio/.test(task.message)
    ? 88
    : streamLength
      ? 65 + Math.min(22, streamLength / 350)
      : /解析|分析/.test(task.message)
        ? 20
        : 5
  return {
    ...task,
    startedAt: prior?.startedAt ?? task.startedAt ?? now,
    phaseFloor: Math.max(prior?.phaseFloor ?? 0, phase),
  }
}

export function progressAt(task: LiveTask, now = Date.now()) {
  const running = task.status === 'running'
  const elapsed = running ? Math.max(0, (now - (task.startedAt ?? now)) / 1000) : 0
  const d = task.draw
  const stale = !!d && ['render', 'probe'].includes(d.phase) && now - d.updated > 33000
  const phase = task.phaseFloor ?? 5
  const percent = !running
    ? undefined
    : !task.scenery
      ? Math.floor(phase + (95 - phase) * (1 - Math.exp(-elapsed / 65)))
      : !d || stale
        ? undefined
        : d.phase === 'done'
          ? 100
          : d.phase === 'render' && d.total > 0
            ? Math.min(99, Math.floor((100 * d.saved) / d.total))
            : undefined
  return { elapsed, stale, percent }
}
