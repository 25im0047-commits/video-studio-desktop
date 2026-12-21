import fs from 'node:fs'
import { atomic, join } from './store'

export type Drawing = {
  phase: 'probe' | 'ready' | 'render' | 'done' | 'slow' | 'error' | 'stopped'
  total: number
  saved: number
  shot: number
  shots: number
  eta: number
  updated: number
}

export function readDrawing(dir: string, job: string): Drawing | undefined {
  let fd: number | undefined
  try {
    const file = join(dir, 'studio-progress.json')
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
    const st = fs.fstatSync(fd)
    if (!st.isFile() || st.size > 1024 || st.nlink !== 1) return
    const bytes = Buffer.alloc(1025)
    if (fs.readSync(fd, bytes) !== st.size) return
    const { id, phase, total, saved, shot, shots, eta, updated } = JSON.parse(
      bytes.subarray(0, st.size).toString(),
    )
    if (
      id !== job ||
      typeof phase !== 'string' ||
      !['probe', 'ready', 'render', 'done', 'slow', 'error', 'stopped'].includes(phase) ||
      ![total, saved, shot, shots, eta, updated].every(Number.isSafeInteger) ||
      total < 1 ||
      total > 1000000 ||
      saved < 0 ||
      saved > total ||
      (phase === 'done' && saved !== total) ||
      shots < 1 ||
      shots > 100 ||
      shot < 1 ||
      shot > shots ||
      eta < 0 ||
      eta > 864000 ||
      updated > Date.now() + 1500 ||
      updated < 0
    )
      return
    return { phase: phase as Drawing['phase'], total, saved, shot, shots, eta, updated }
  } catch {
    return
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

export function watchDrawing(
  dir: string,
  job: string,
  signal: AbortSignal,
  update: (data: Drawing) => void,
) {
  let last = 0
  const poll = () => {
    const state = readDrawing(dir, job)
    if (state && state.updated > last) {
      last = state.updated
      update(state)
    }
  }
  const timer = setInterval(poll, 550)
  const close = () => {
    clearInterval(timer)
    signal.removeEventListener('abort', close)
    poll()
    try {
      atomic(join(dir, 'studio-closed'), job)
    } catch {
      /* The CLI also watches its parent. */
    }
  }
  signal.addEventListener('abort', close, { once: true })
  return close
}
