import type { Context, Memory } from './management'

export const modes: Record<Context['mode'], string> = {
  fresh: '完全に新規',
  inherit: 'セクションの記憶を継承',
  choose: '個別指定',
}
export const memoryKinds: Record<Memory['origin'], string> = {
  explicit: '明示された好み',
  inferred: '推定した好み',
  technique: '制作ノウハウ',
}
export const noteLabels = {
  script: '台本',
  accepted: '採用した演出',
  rejected: '不採用の演出',
  problem: '課題',
  solution: '解決方法',
  memo: '制作メモ',
}
export type ContextPreview = {
  mode: Context['mode']
  fingerprint: string
  digest: string
  project: string
  operations: string[]
  sections: { id: string; name: string; rules: string }[]
  works: { id: string; name: string; revision: number }[]
  memories: { id: string; text: string; section?: string; origin: Memory['origin']; sources: string[] }[]
  files: { id: string; name: string; source: string }[]
  entries: { id: string; name: string }[]
  notes: number
  quality: number
}
