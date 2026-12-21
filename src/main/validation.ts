import { active, id, newProject } from '../shared/model'
import { defaultsAI, total, USD } from '../shared/providers'
import { atomic, join, type Store } from './store'
import type { Agents } from './agent'
import type { Platform } from './openai'
import { clean } from './codex'
import { resolveContext } from './context'

// Entry only via the isolated verification profile and a native confirmation.
// Use the same agent, project, context permissions and usage path as an editor turn.
export async function validateProviders(db: Store, agents: Agents, platform: Platform, dir: string) {
  const info = platform.info()
  if (
    !info.validation?.registered ||
    !info.ready ||
    platform.checking ||
    !info.models.some(m => m.id === defaultsAI.edit.model)
  )
    throw Error('検証にはgpt-5.4-miniが必要です。モデルを変更せず停止しました')
  const original = platform.settings
  const session = id(),
    requestId = id(),
    project = db.save(newProject('引き継ぎテスト', 960, 540, 30), '', true).id
  const cfg = { ...structuredClone(original), fallback: 'manual' as const }
  const previous = 'SKY' + id().slice(0, 5).toUpperCase(),
    next = 'SEA' + id().slice(0, 5).toUpperCase(),
    denied = 'PRIVATE-' + id()
  const checks: string[] = []
  const turn = (prompt: string, api = false) => {
    cfg.sessions[project + '_' + session] = {
      provider: api ? 'api' : 'codex',
      choice: { model: defaultsAI.edit.model, effort: 'low' },
    }
    platform.configure(cfg)
    if (JSON.stringify(resolveContext(db, db.get(project)).payload).includes(denied))
      throw Error('別セクションが含まれるため中止しました')
    return agents.start({
      session,
      project,
      prompt: prompt + ' 操作JSONのみ。render:false。外部通信、ファイル書込、コマンド不要。',
      access: api ? 'workspace' : 'read',
      fileIds: [],
      model: '',
      effort: 'low',
      mode: 'direct',
      noRender: true,
      scope: { type: 'all' },
      requestId,
    })
  }
  let failure = ''
  try {
    platform.progress('1/3　Codexでテスト作品を制作中', project)
    db.savePrefs({ ...db.prefs, network: false })
    db.management.section('create', { value: { name: '対象外 ' + id().slice(0, 5), rules: denied } })
    const a = await turn(
      '次の編集で使用するタイトルの決定稿は ' +
        previous +
        ' です。決定稿は会話だけに記憶し、この回は仮タイトルの文字「MOON」だけをテキストクリップ1個で0から90フレーム、白色で中央に追加。',
    )
    if (!a.doc || active(a.doc).clips[0]?.p.text !== 'MOON') throw Error('初回制作を確認できません')
    checks.push('Codex制作')
    const edited = db.get(project)
    db.save({ ...edited, notes: '手動の指定色 #55ddcc' }, 'テスト変更')
    platform.progress('2/3　APIで履歴・編集・音声を確認中', project)
    const b = await turn(
      '最初に list_files を一度呼び、input.json があるか確認。ほかの関数は呼ばない。仮タイトルMOONの本文を、前のユーザーが指定したタイトルの決定稿に変更し、色を最新の手動メモで指定した色にset。soundsで2秒の柔らかなベルを1つ生成し、オーディオトラックに0から60フレームのaudioとして追加。別途、次回使う署名は ' +
        next +
        ' 。この署名は会話のanswerにだけ残す。今回の映像には署名を入れない。',
      true,
    )
    if (!b.doc) throw Error('API編集結果なし')
    const messages = db.sessions(project).find(s => s.id === session)!.messages
    const title = active(b.doc).clips.find((v: any) => v.kind === 'text')
    if (
      !title ||
      title.p.text !== previous ||
      String(title.p.color).toLowerCase() !== '#55ddcc' ||
      JSON.stringify(messages).includes(denied)
    )
      throw Error('APIへの履歴または手動変更の引き継ぎを確認できません')
    checks.push('API引き継ぎ・編集', '別セクション除外')
    if (messages.some(m => m.role === 'tool' && m.text === '完了　list_files')) checks.push('ローカル操作')
    if (
      b.produced.some(
        (a: any) => a.kind === 'audio' && active(b.doc).clips.some((c: any) => c.asset === a.id),
      )
    )
      checks.push('Audio Studio')
    platform.progress('3/3　CodexでAPIの変更を再確認中', project)
    const c = await turn(
      '先ほど指定した署名を今のタイトル本文の末尾に半角ハイフン区切りで追加してください。色や音声は変えない。',
    )
    if (
      !c.doc ||
      !active(c.doc).clips.some(
        (v: any) => v.p.text === previous + '-' + next && String(v.p.color).toLowerCase() === '#55ddcc',
      ) ||
      !active(c.doc).clips.some(v => v.kind === 'audio' && b.produced.some((a: any) => a.id === v.asset))
    )
      throw Error('Codexへの引き継ぎを確認できません')
    checks.push('Codex再編集')
    if (checks.length !== 6) throw Error('一部ツールの実行記録を確認できません')
  } catch (e) {
    failure = clean(e).slice(0, 220)
  } finally {
    try {
      platform.configure(original)
    } catch {
      failure = '接続設定の復帰を確認してください'
    }
    const rows = platform.usage.rows
    const cost = total(rows.filter(r => r.state === 'done'))
    const message =
      (failure ? '中断　' + failure : '検証完了') + ' ／ ' + checks.join('・') + ' ／ 推定 ' + USD(cost)
    platform.complete(message)
    atomic(join(dir, 'verification-result.json'), {
      checks,
      success: !failure,
      requests: rows.length,
      cost,
      reserved: total(rows.map(r => ({ ...r, usd: r.reserved ?? r.usd }))),
      input: rows.reduce((s, r) => s + r.input, 0),
      output: rows.reduce((s, r) => s + r.output, 0),
    })
  }
}
