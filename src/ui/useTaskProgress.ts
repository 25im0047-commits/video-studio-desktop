import { useEffect, useState } from 'react'
import { progressAt, type LiveTask } from './taskProgress'

export function useTaskProgress(task: LiveTask) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (task.status !== 'running') return
    const timer = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(timer)
  }, [task.status])
  return progressAt(task)
}
