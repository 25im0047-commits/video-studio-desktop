import { tr } from '../shared/locale'
import { useState } from 'react'
import {
  Plus,
  Plug,
  Sheet,
  Upload,
  Download,
  Play,
  ChevronRight,
  FilePlus,
  Folder,
  LoaderCircle,
  Square,
} from 'lucide-react'
import { type Entry, type Project, active } from '../shared/model'
import { describe, examples, adapterSchema, type Adapter } from '../shared/extension'
import { call, useStudio } from './state'
import { Btn, Dialog, Field, Select, Toggle } from './common'
import { Resolution } from './Project'

function readable(e: unknown) {
  return String(e)
    .replace(/^Error(?:: Error invoking remote method '[^']+'?)*: (?:Error: )?/, '')
    .slice(0, 700)
}
export function Extensions() {
  const u = useStudio(),
    tools = u.library.entries.filter(e => e.type === 'extension')
  return (
    <section className="extensionList">
      <div className="between">
        <h3>{tr('編集ツール')}</h3>
        <Btn icon={Plus} onClick={() => u.show('extension')}>
          {tr('拡張を追加')}
        </Btn>
      </div>
      {tools.map(entry => {
        const checked = adapterSchema.safeParse(entry.data)
        const a = checked.data,
          generate = a?.kind === 'generator',
          search = a?.kind === 'search'
        const label = generate ? '生成' : search ? '検索' : a?.kind === 'importer' ? '読み込む' : '書き出す'
        return (
          <div key={entry.id} className="toolRow">
            {search || generate ? <Plug size={19} /> : <Sheet size={19} />}
            <div>
              <b>{entry.name}</b>
              <small>{checked.success ? describe(entry) : tr('形式を確認してください')}</small>
            </div>
            <Btn
              icon={Download}
              small
              label={entry.name + tr('のJSONを保存')}
              onClick={() => call('exportEntry', entry.id)}
            />
            <Toggle
              label={entry.name + tr('を有効にする')}
              value={!entry.trash}
              onChange={v => call('entry', { ...entry, trash: !v })}
            />
            <Btn
              disabled={!checked.success || !!entry.trash}
              onClick={() => u.show(search ? 'web' : 'runExtension', entry)}
            >
              {tr(label)}
              <ChevronRight size={14} />
            </Btn>
          </div>
        )
      })}
    </section>
  )
}
export function InstallDialog() {
  const u = useStudio()
  const [source, change] = useState(''),
    [preset, pick] = useState(''),
    [preview, inspect] = useState<{ name: string; summary: string; code: boolean }>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const put = (v: string) => {
    change(v)
    fail('')
    inspect(undefined)
  }
  const validate = async () => {
    wait(true)
    fail('')
    try {
      if (!preview) inspect(await call('inspectExtension', source))
      else {
        const result: Entry = await call('installExtension', source)
        u.show()
        u.notice(result.name + tr(' を追加しました'))
      }
    } catch (e) {
      fail(readable(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog
      title={tr('拡張を追加')}
      size="templateDialog"
      actions={
        <>
          <Btn onClick={() => u.show()}>{tr('キャンセル')}</Btn>
          <Btn className="primary" disabled={!source.trim() || busy} onClick={validate}>
            {preview ? tr('追加する') : tr('設定を確認')}
          </Btn>
        </>
      }
    >
      <div className="form">
        <div className="row">
          <Btn
            icon={Upload}
            disabled={busy}
            onClick={async () => {
              try {
                const text = await call('readExtension')
                if (text) {
                  pick('')
                  put(text)
                }
              } catch (e) {
                fail(readable(e))
              }
            }}
          >
            {tr('JSONを選択')}
          </Btn>
          <Select
            label={tr('定義の例')}
            options={{ '': tr('定義の例'), ...Object.fromEntries(examples.map((m, i) => [i, m.name])) }}
            value={preset}
            onChange={v => {
              pick(v)
              put(v ? JSON.stringify(examples[+v], null, 2) : '')
            }}
          />
        </div>
        <textarea
          className="manifestSource"
          aria-label={tr('拡張のJSON')}
          placeholder={tr('JSONを貼り付けるか、ファイルまたは定義の例を選択')}
          spellCheck={false}
          rows={13}
          value={source}
          disabled={busy}
          onChange={e => put(e.target.value)}
        />
        {preview && (
          <div className="extensionSummary">
            <b>{preview.name}</b>
            <span>{preview.summary}</span>
            {preview.code && (
              <small className="warn">
                {tr('演出コードが含まれます。再生とプレビューでは隔離環境で実行します。')}
              </small>
            )}
          </div>
        )}
        {error && <p className="warn">{error}</p>}
      </div>
    </Dialog>
  )
}
export function ToolDialog() {
  const u = useStudio(),
    entry = u.meta as Entry
  const a = adapterSchema.parse(entry.data)
  return <RunTool entry={entry} spec={a} />
}
function RunTool({ entry, spec: a }: { entry: Entry; spec: Adapter }) {
  const u = useStudio()
  const [name, setName] = useState(entry.name),
    [source, change] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState('')
  const [res, setRes] = useState({ w: u.prefs.w, h: u.prefs.h, fps: u.prefs.fps })
  const projects = u.projects.filter(p => p.status === 'active')
  const [selected, pick] = useState(u.current || projects[0]?.id || '')
  const project = projects.find(d => d.id === selected)
  const [result, done] = useState<{ rows: number; leaf: string; file: string; skipped: number }>()
  const key = entry.id,
    gen = a.kind === 'generator',
    out = a.kind === 'exporter'
  const close = () => {
    if (!busy) u.show()
  }
  const allowed = out ? !!project : !!name.trim() && !!source.trim() && (!gen || u.prefs.network)
  const run = async () => {
    if (!allowed || busy) return
    fail('')
    wait(true)
    try {
      if (gen) {
        const asset = await call('runGenerator', { key, name, prompt: source })
        u.show('asset', asset.id)
      } else if (out) {
        await u.save(selected)
        const doc = u.projects.find(d => d.id === selected)!
        if (!doc || !project || doc.active !== project.active)
          throw Error(tr('対象が変わりました。選び直してください'))
        done(await call('exportTable', { key, project: selected, rev: doc.rev }))
      } else {
        const doc: Project = await call('importTable', {
          key,
          source,
          options: { ...res, name: name.trim() },
        })
        u.replace(doc)
        u.open(doc.id)
      }
    } catch (e) {
      fail(readable(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog
      title={entry.name}
      size="templateDialog"
      close={close}
      actions={
        <>
          {busy && gen ? (
            <Btn icon={Square} onClick={() => call('stopGenerator', key)}>
              {tr('受け取りを停止')}
            </Btn>
          ) : (
            <Btn disabled={busy} onClick={close}>
              {tr('閉じる')}
            </Btn>
          )}
          {result ? (
            <Btn className="primary" icon={Folder} onClick={() => call('findTable', result.leaf)}>
              {tr('Finderで表示')}
            </Btn>
          ) : (
            <Btn
              className="primary"
              disabled={!allowed || busy}
              icon={busy ? LoaderCircle : gen ? Play : out ? Download : FilePlus}
              onClick={run}
            >
              {busy
                ? tr('処理中')
                : out
                  ? tr('表を書き出す')
                  : gen
                    ? tr('送信して生成')
                    : tr('新規プロジェクトに読み込む')}
            </Btn>
          )}
        </>
      }
    >
      <div className="form">
        <div className="extensionSummary">{describe(entry)}</div>
        {out ? (
          <>
            <Field name={tr('プロジェクト')}>
              <Select
                label={tr('書き出すプロジェクト')}
                options={Object.fromEntries(projects.map(p => [p.id, p.name]))}
                value={selected}
                onChange={v => {
                  done(undefined)
                  pick(v)
                }}
              />
            </Field>
            {project ? (
              <Field name={tr('シーケンス')}>{active(project).name}</Field>
            ) : (
              <p className="warn">{tr('先にプロジェクトを作成してください。')}</p>
            )}
            {a.target === 'timeline' && (
              <small>
                {tr('レイヤー内の基本項目を書き出します。演出コード、キー、カメラや照明は含みません。')}
              </small>
            )}
            {result && (
              <>
                <b>
                  {result.rows}
                  {tr('行を書き出しました')}
                </b>
                <code>{result.file}</code>
                {!!result.skipped && (
                  <small>
                    {tr('対象外')} {result.skipped} {tr('件')}
                  </small>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <Field name={gen ? tr('素材名') : tr('プロジェクト名')}>
              <input
                aria-label={tr('名前')}
                value={name}
                maxLength={140}
                disabled={busy}
                onChange={e => setName(e.target.value)}
              />
            </Field>
            {gen ? (
              <>
                <textarea
                  aria-label={tr('生成の指示')}
                  rows={5}
                  maxLength={8000}
                  placeholder={tr('生成する内容を入力')}
                  value={source}
                  disabled={busy}
                  onChange={e => change(e.target.value)}
                />
                <small>
                  {tr(
                    '表示したローカル接続先へ指示と形式を送ります。外部サービスへの転送や課金がないことをツール側で確認してください。',
                  )}
                </small>
                {!u.prefs.network && <p className="warn">{tr('ネットアクセスがオフです。')}</p>}
              </>
            ) : a.kind === 'importer' ? (
              <>
                <Resolution v={res} change={v => setRes({ ...res, ...v })} />
                <div className="between">
                  <small>
                    {Object.values(a.columns).join(' ・ ')}　／　
                    {{ frames: tr('フレーム'), seconds: tr('秒'), milliseconds: tr('ミリ秒') }[a.unit]}
                  </small>
                  <Btn
                    icon={Upload}
                    onClick={async () => {
                      try {
                        const text = await call('readTable', key)
                        if (text) change(text)
                      } catch (e) {
                        fail(readable(e))
                      }
                    }}
                  >
                    {tr('表を選択')}
                  </Btn>
                </div>
                <textarea
                  aria-label={tr('表の内容')}
                  className="manifestSource"
                  rows={7}
                  spellCheck={false}
                  value={source}
                  placeholder={tr('表データを貼り付け')}
                  onChange={e => change(e.target.value)}
                />
              </>
            ) : null}
          </>
        )}
        {error && <p className="warn">{error}</p>}
      </div>
    </Dialog>
  )
}
