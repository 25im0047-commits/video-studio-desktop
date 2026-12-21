export const categories = {
  movies: '完成動画',
  outputs: '書き出し履歴',
  projects: '編集データ',
  projectMedia: '専用素材',
  sectionMedia: 'セクション共有素材',
  globalMedia: '全体共通素材',
  library: 'ライブラリ情報',
  aiWork: 'AIの作業ファイル',
  sessions: 'AI会話',
  reviews: '品質確認の素材',
  reports: '品質レポート',
  previews: 'プレビュー',
  thumbnails: 'サムネイル',
  proxy: 'プロキシ・変換キャッシュ',
  snapshots: '書き出し時の版',
  versions: 'バージョン履歴',
  backups: 'バックアップ',
  dependencies: '依存関係',
  temp: '一時ファイル',
  failed: '失敗・中断した書き出し',
  internal: '管理データ',
  other: 'その他',
} as const
export type Category = keyof typeof categories
export const importance = {
  essential: '必須データ',
  final: '完成品',
  generated: '再生成可能',
  consider: '整理候補',
} as const
export type Action =
  'cache' | 'temp' | 'failed' | 'review' | 'intermediate' | 'version' | 'unused' | 'compact'
export type DiskItem = {
  id: string
  name: string
  category: Category
  importance: keyof typeof importance
  size: number
  allocated: number
  physical: number
  privateBytes?: number
  modified: number
  projects: string[]
  sections: string[]
  used: string[]
  tags: string[]
  asset?: string
  job?: string
  duplicate?: string
  external?: boolean
  shared?: boolean
  pinned?: boolean
  action?: Action
  reason?: string
  impact?: string
  auto?: boolean
  reclaim: number
}
export type Group = { id: string; name: string; bytes: number; logical: number; files: number }
export type StorageReport = {
  token: string
  at: number
  free: number
  total: number
  physical: number
  allocated: number
  privateBytes: number
  logical: number
  count: number
  externalFree: number
  separateVolume: boolean
  destinationFree?: number
  recoverable: number
  cache: number
  duplicates: number
  shared: number
  unknown: number
  auto: number
  items: DiskItem[]
  sections: Group[]
  projects: Group[]
  classes: Group[]
  notice: string[]
  errors: string[]
}
export const actionLabels: Record<Action, string> = {
  cache: 'キャッシュ',
  temp: '古い一時ファイル',
  failed: '失敗した書き出し',
  review: '品質確認の素材',
  intermediate: '古い確認用動画',
  version: '古い自動保存',
  unused: '未使用素材',
  compact: '重複の最適化',
}
export const storageTags = [
  'AI生成画像',
  'AI作業素材',
  'AI生成音声',
  '3Dモデル',
  'テクスチャ',
  '読み上げ',
  '動画',
  'Audio Studio',
  '重複',
  '古いレンダリング',
  'アーカイブ',
  '固定済み',
  '未使用',
  '外部と一致',
]
