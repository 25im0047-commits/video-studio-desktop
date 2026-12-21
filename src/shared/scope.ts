import { applyOps } from './edit'
import { projectChanges } from './history'
import { type Assets, type Project, type Scope } from './model'

// Stage a complete, validated change. The caller must obtain a one-use confirmation
// before committing any result with a proposal. An unattended fix never escalates.
export function prepareChanges(
  base: Project,
  ops: unknown[],
  assets: Assets,
  scope: Scope,
  reason?: unknown,
) {
  try {
    return { edited: applyOps(base, ops, assets, scope) }
  } catch (error) {
    if (scope.type === 'all' || typeof reason !== 'string' || !reason.trim()) throw error
    const edited = applyOps(base, ops, assets, { type: 'all' })
    const changes = projectChanges(base, edited)
    if (!changes.length) throw error
    const details = JSON.stringify(ops, null, 2)
    if (changes.length > 100 || details.length > 100000)
      throw Error('範囲外の変更を小分けにして確認してください')
    const rows = changes.map(c => ({
      kind: c.kind,
      type: c.type,
      name: c.name,
      sequence: c.sequence,
      code: !!c.code,
      fields: c.fields
        .slice(0, 12)
        .map(f => ({ key: f.key, old: f.old?.slice(0, 120), now: f.now?.slice(0, 120) })),
      more: c.extra + Math.max(0, c.fields.length - 12),
    }))
    return {
      edited,
      proposal: { reason: reason.trim().slice(0, 1400), revision: base.rev, scope, rows, details },
    }
  }
}
export type ApprovalPreview = NonNullable<ReturnType<typeof prepareChanges>['proposal']>
