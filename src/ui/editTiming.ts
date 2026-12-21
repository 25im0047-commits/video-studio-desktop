// Assign neighbours to the same cursor so that different cursors work in different regions.
export function editTiming(n: number) {
  if (n < 1) return []
  const count = Math.min(n, 50, Math.max(3, Math.ceil(n / 5)))
  return Array.from({ length: count }, (_, i) => {
    const first = Math.floor((i * n) / count)
    const end = Math.floor(((i + 1) * n) / count)
    const delay = (i * 93) % 224
    const step = Math.min(560 - ((i * 17) % 63), (2740 - delay) / (end - first))
    const duration = delay + step * (end - first) + 150
    return { first, end, delay, step, duration }
  })
}
