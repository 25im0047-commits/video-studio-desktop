import { useEffect, useState } from 'react'
import {
  Brain,
  Check,
  CopyPlus,
  FileText,
  History,
  NotebookText,
  Pencil,
  Plus,
  Power,
  Trash2,
  Sparkles,
  Archive,
  Clapperboard,
  RotateCcw,
} from 'lucide-react'
import { tr, optionsFor } from '../shared/locale'
import { memoryKinds, noteLabels, modes } from '../shared/context'
import { dateText, browseAssets, type ProductionNote, type Memory } from '../shared/management'
import type { Session } from '../shared/model'
import { call, st, useStudio } from './state'
import { Btn, cx, Dialog, Field, Search, Select, Toggle, Empty } from './common'
import { memorySource } from './Context'
import { quality } from './Finished'

const statuses = { pending: '承認待ち', active: '有効', off: '無効' }
const sectionList = () => Object.fromEntries(st.management.sections.map(s => [s.id, s.name]))
const scopeOptions = () => ({ '': tr('全体共通'), ...sectionList() })
type Editable = Partial<Memory> & { text: string }
export function Memories({ dialog = false }: { dialog?: boolean }) {
  const u = useStudio(),
    m = u.management
  const [scope, filter] = useState<string>(dialog && typeof u.meta === 'string' ? u.meta : 'all')
  const [status, choose] = useState('all'),
    [q, set] = useState(''),
    [item, edit] = useState<Editable>(),
    [ask, remove] = useState(''),
    [error, fail] = useState(''),
    [busy, lock] = useState(false)
  const matches = m.memories
    .filter(
      v =>
        (scope === 'all' || (v.section || '') === scope) &&
        (status === 'all' || v.status === status) &&
        (v.text + ' ' + memorySource(v)).toLowerCase().includes(q.trim().toLowerCase()),
    )
    .sort(
      (a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || b.updated - a.updated,
    )
  const run = async (action: string, payload?: Partial<Memory>) => {
    lock(true)
    fail('')
    try {
      const before = m.memories.length
      const data =
        action === 'collect' ? await call('collectMemory') : await call('memory', { ...payload, action })
      u.data.management = data
      if (action === 'collect') {
        filter('all')
        choose('all')
        set('')
        u.notice(
          data.memories.length === before
            ? tr('新しい候補はありません')
            : data.memories.length - before + tr(' 件を追加しました'),
        )
      }
      if (action === 'save') {
        choose('all')
        filter(payload?.section || '')
        set('')
      }
      edit(undefined)
      remove('')
      u.bump()
    } catch (e) {
      fail(String(e))
    } finally {
      lock(false)
    }
  }
  const body = (
    <div className={cx('memoryPage', 'column', dialog && 'embedded')}>
      {item ? (
        <div className="scroll">
          <div className="form memoryEdit">
            <h3>{tr(item.id ? '記憶を編集' : '記憶を追加')}</h3>
            <Field name={tr('保存先')}>
              <Select
                label={tr('保存先')}
                value={item.section || ''}
                options={scopeOptions()}
                onChange={v => edit({ ...item, section: v || undefined })}
              />
            </Field>
            <Field name={tr('種類')}>
              {item.id ? (
                tr(memoryKinds[item.origin!])
              ) : (
                <Select
                  label={tr('種類')}
                  value={item.origin || 'explicit'}
                  options={{ explicit: tr(memoryKinds.explicit), technique: tr(memoryKinds.technique) }}
                  onChange={v => edit({ ...item, origin: v as Memory['origin'] })}
                />
              )}
            </Field>
            <Field name={tr('内容')}>
              <textarea
                autoFocus
                aria-label={tr('記憶の内容')}
                maxLength={4000}
                rows={7}
                value={item.text}
                onChange={e => edit({ ...item, text: e.target.value })}
              />
            </Field>
            {item.status === 'pending' && <small>{tr('編集後に承認するとAIが参照できます。')}</small>}
            <div className="row">
              <span className="spacer" />
              <Btn
                disabled={busy}
                onClick={() => {
                  edit(undefined)
                  fail('')
                }}
              >
                {tr('キャンセル')}
              </Btn>
              <Btn
                className="primary"
                disabled={busy || !item.text.trim()}
                onClick={() => run('save', item)}
              >
                {tr('保存')}
              </Btn>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="memoryTools">
            <Select
              label={tr('記憶の範囲')}
              options={{ all: tr('すべての範囲'), ...scopeOptions() }}
              value={scope}
              onChange={filter}
            />
            <Select
              label={tr('記憶の状態')}
              value={status}
              onChange={choose}
              options={{ all: tr('すべての状態'), ...optionsFor(statuses) }}
            />
            <Search q={q} set={set} placeholder={tr('記憶を検索')} />
            <span className="spacer" />
            <Btn icon={Sparkles} disabled={busy} onClick={() => run('collect')}>
              {tr('候補を抽出')}
            </Btn>
            <Btn
              className="primary"
              icon={Plus}
              disabled={busy}
              onClick={() => edit({ text: '', section: scope === 'all' ? undefined : scope || undefined })}
            >
              {tr('記憶を追加')}
            </Btn>
          </div>
          <div className="autoMemory">
            <Toggle
              label={tr('自動記憶')}
              value={m.policy.autoMemory}
              onChange={async v => {
                try {
                  await u.policy({ autoMemory: v })
                } catch (e) {
                  fail(String(e))
                }
              }}
            />
            <strong>{tr('自動記憶')}</strong>
            <small>
              {tr(
                '参考URLや明示した方針、3作品以上で共通する好みを同じセクションに保存します。URLの内容は自動で取得しません。',
              )}
            </small>
          </div>
          <div className="scroll">
            {!matches.length && (
              <Empty
                icon={Brain}
                title={tr(m.memories.length ? '一致する記憶がありません' : '記憶はありません')}
              >
                <small>{tr('候補はこのMacの修正指示や制作記録から抽出します。')}</small>
              </Empty>
            )}
            {matches.map(v => (
              <article key={v.id} className="memoryItem">
                <div>
                  <div className="memoryMeta">
                    <b className={cx(v.status === 'active' && 'ok', v.status === 'pending' && 'pending')}>
                      {tr(statuses[v.status])}
                    </b>
                    {v.automatic && <small>{tr('自動')}</small>}
                    <small>{memorySource(v)}</small>
                  </div>
                  <p>{v.text}</p>
                </div>
                <div className="row">
                  {ask === v.id ? (
                    <>
                      <Btn onClick={() => remove('')}>{tr('キャンセル')}</Btn>
                      <Btn
                        disabled={busy}
                        className="destructive"
                        onClick={() => run('remove', { id: v.id })}
                      >
                        {tr('削除する')}
                      </Btn>
                    </>
                  ) : (
                    <>
                      {v.status !== 'active' && (
                        <Btn
                          icon={Check}
                          className={v.status === 'pending' ? 'primary' : ''}
                          disabled={busy}
                          onClick={() => run('approve', { id: v.id })}
                        >
                          {tr(v.status === 'pending' ? '承認' : '有効にする')}
                        </Btn>
                      )}
                      <Btn icon={Pencil} label={tr('記憶を編集')} disabled={busy} onClick={() => edit(v)} />
                      {v.status !== 'off' && (
                        <Btn
                          icon={Power}
                          label={tr('無効にする')}
                          disabled={busy}
                          onClick={() => run('off', { id: v.id })}
                        />
                      )}
                      <Btn
                        icon={Trash2}
                        label={tr('記憶を削除')}
                        disabled={busy}
                        onClick={() => remove(v.id)}
                      />
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
      {error && <p className="warn">{error}</p>}
    </div>
  )
  return dialog ? (
    <Dialog title={tr('AIの記憶')} size="large">
      {body}
    </Dialog>
  ) : (
    body
  )
}

const recordTabs = {
  notes: '制作メモ',
  chat: 'AIとの会話',
  assets: '使用素材',
  history: '編集履歴',
  jobs: '品質確認・完成動画',
}
type Revision = { id: string; rev: number; time: number; reason: string }
export function Records() {
  const u = useStudio(),
    key = u.meta as string,
    d = u.projects.find(v => v.id === key)!
  const [tab, show] = useState<keyof typeof recordTabs>('notes'),
    [history, set] = useState<Revision[]>([]),
    [sessions, save] = useState<Session[]>([])
  const [kind, select] = useState<ProductionNote['kind']>('script'),
    [value, write] = useState(''),
    [note, edit] = useState(''),
    [ask, remove] = useState(''),
    [error, fail] = useState(''),
    [busy, lock] = useState(false)
  const notes = u.management.notes.filter(n => n.project === key)
  const assets = browseAssets(u.management, u.data.book, d, {
    scope: 'project',
    project: key,
    section: u.management.membership[key] || '',
  })
  const jobs = u.data.jobs.filter(v => v.project === key)
  useEffect(() => {
    let live = true
    void u
      .save(key)
      .then(() => Promise.all([call('sessions', key), call('history', key)]))
      .then(([a, b]) => {
        if (live) {
          save(a)
          set(b)
        }
      })
      .catch(e => {
        if (live) fail(String(e))
      })
    return () => {
      live = false
    }
  }, [key])
  const submit = async (action: 'save' | 'remove', id = note) => {
    lock(true)
    fail('')
    try {
      u.data.management = await call('note', {
        project: key,
        action,
        id: id || undefined,
        text: value,
        kind,
      })
      if (action === 'save' || note === id) {
        write('')
        edit('')
      }
      remove('')
      u.bump()
    } catch (e) {
      fail(String(e))
    } finally {
      lock(false)
    }
  }
  const reset = () => {
    write('')
    edit('')
    fail('')
  }
  return (
    <Dialog title={tr('制作記録') + '　·　' + d.name} size="large">
      <div className="column recordBody">
        <div className="segment recordTabs">
          {(Object.keys(recordTabs) as (keyof typeof recordTabs)[]).map(k => (
            <Btn key={k} active={k === tab} onClick={() => show(k)}>
              {tr(recordTabs[k])}
            </Btn>
          ))}
        </div>
        {tab === 'notes' && (
          <div className="noteComposer">
            <textarea
              value={value}
              onChange={e => write(e.target.value)}
              aria-label={tr('記録の内容')}
              maxLength={100000}
              placeholder={tr('台本、演出の採否、課題や解決方法を記録')}
            />
            <div>
              <Select
                label={tr('記録の種類')}
                options={optionsFor(noteLabels)}
                value={kind}
                onChange={v => select(v as ProductionNote['kind'])}
              />
              {note && <Btn onClick={reset}>{tr('キャンセル')}</Btn>}
              <Btn className="primary" disabled={busy || !value.trim()} onClick={() => submit('save')}>
                {tr(note ? '保存' : '記録を追加')}
              </Btn>
            </div>
          </div>
        )}
        {error && <p className="warn">{error}</p>}
        <div className="scroll" key={tab}>
          {tab === 'notes' && (
            <>
              {d.notes && (
                <div className="recordLine">
                  <b>{tr('プロジェクト情報')}</b>
                  <p>{d.notes}</p>
                </div>
              )}
              {notes.map(n => (
                <article className="recordLine" key={n.id}>
                  <div className="row">
                    <b>{tr(noteLabels[n.kind])}</b>
                    <small>
                      v{n.revision} · {dateText(n.time)}
                    </small>
                    <span className="spacer" />
                    {ask === n.id ? (
                      <>
                        <Btn onClick={() => remove('')}>{tr('キャンセル')}</Btn>
                        <Btn className="destructive" onClick={() => submit('remove', n.id)}>
                          {tr('削除する')}
                        </Btn>
                      </>
                    ) : (
                      <>
                        <Btn
                          icon={Pencil}
                          label={tr('記録を編集')}
                          onClick={() => {
                            write(n.text)
                            select(n.kind)
                            edit(n.id)
                          }}
                        />
                        <Btn icon={Trash2} label={tr('記録を削除')} onClick={() => remove(n.id)} />
                      </>
                    )}
                  </div>
                  <p>{n.text}</p>
                </article>
              ))}
              {!d.notes && !notes.length && (
                <Empty title={tr('制作メモはありません')} icon={NotebookText} />
              )}
            </>
          )}
          {tab === 'chat' && (
            <>
              {sessions.map(s => (
                <details className="recordLine" key={s.id}>
                  <summary>
                    {s.name} · {s.messages.length}
                  </summary>
                  {s.messages.map((v, i) => (
                    <div className="recordTurn" key={i}>
                      <small>
                        {tr(
                          (
                            { user: '依頼', assistant: '回答', tool: 'ツール', error: 'エラー' } as Record<
                              string,
                              string
                            >
                          )[v.role] || v.role,
                        )}{' '}
                        · {dateText(v.date)}
                        {v.context &&
                          ' · ' +
                            tr(modes[v.context.mode as keyof typeof modes] || v.context.mode) +
                            ' · ' +
                            v.context.digest.slice(0, 10)}
                      </small>
                      <p>{v.text}</p>
                      {v.context && (
                        <details>
                          <summary>{tr('当時の参照範囲')}</summary>
                          <p>
                            {v.context.sources
                              .map(
                                k =>
                                  u.projects.find(v => v.id === k)?.name ||
                                  u.management.sections.find(v => v.id === k)?.name ||
                                  u.data.book.entries.find(v => v.id === k)?.name ||
                                  k,
                              )
                              .join('、')}
                          </p>
                          {v.context.assets.map(k => (
                            <small key={k}>{assets.find(a => a.id === k)?.name || k.slice(0, 12)}</small>
                          ))}
                          {v.context.memories.map(k => (
                            <small key={k}>
                              {u.management.memories.find(v => v.id === k)?.text || tr('削除済み')}
                            </small>
                          ))}
                        </details>
                      )}
                      {v.job && (
                        <Btn small onClick={() => u.toJob(v.job!)}>
                          {tr('書き出し履歴')}
                        </Btn>
                      )}
                    </div>
                  ))}
                  <Btn
                    icon={RotateCcw}
                    onClick={() => {
                      u.sessionIds[key] = s.id
                      u.open(key)
                      u.right = 'AI'
                      u.arrange({ hideRight: false })
                    }}
                  >
                    {tr('会話を開く')}
                  </Btn>
                </details>
              ))}
              {!sessions.length && <Empty title={tr('会話はありません')} icon={FileText} />}
            </>
          )}
          {tab === 'assets' && (
            <>
              {assets.map(a => (
                <div className="row recordLine" key={a.id}>
                  <strong>{a.name}</strong>
                  <span className="spacer" />
                  <small>
                    {a.kind} · {a.id.slice(0, 12)}
                  </small>
                  <Btn
                    icon={Archive}
                    label={tr('Finderで表示')}
                    onClick={() => call('find', { asset: a.id })}
                  />
                </div>
              ))}
              {!assets.length && <Empty title={tr('素材はありません')} icon={CopyPlus} />}
            </>
          )}
          {tab === 'history' && (
            <>
              <div className="row recordLine">
                <b>
                  v{d.rev} · {tr('現在の版')}
                </b>
                <span className="spacer" />
                <Btn
                  icon={History}
                  onClick={() => {
                    u.open(key)
                    u.show('history')
                  }}
                >
                  {tr('バージョン履歴')}
                </Btn>
              </div>
              {history.map(v => (
                <div className="row recordLine" key={v.id}>
                  <b>
                    v{v.rev} · {tr(v.reason)}
                  </b>
                  <span className="spacer" />
                  <small>{dateText(v.time)}</small>
                </div>
              ))}
            </>
          )}
          {tab === 'jobs' && (
            <>
              {jobs.map(j => (
                <article key={j.id} className="recordLine">
                  <div className="row">
                    <b>
                      v{j.rev} · {j.name}
                    </b>
                    <small>{quality(j)}</small>
                    <span className="spacer" />
                    <Btn onClick={() => u.toJob(j.id)}>{tr('詳細')}</Btn>
                    {u.management.receipts[j.id]?.state === 'ready' && (
                      <Btn className="primary" onClick={() => u.toMovie(j.id)}>
                        {tr('完成動画を開く')}
                      </Btn>
                    )}
                  </div>
                  <p>{j.review?.summary}</p>
                  {j.review?.issues?.map((t: string, i: number) => (
                    <p key={i}>{t}</p>
                  ))}
                </article>
              ))}
              {!jobs.length && <Empty title={tr('書き出し履歴はありません')} icon={Clapperboard} />}
            </>
          )}
        </div>
      </div>
    </Dialog>
  )
}
