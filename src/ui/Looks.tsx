import { tr } from '../shared/locale'
import { useMemo, useState, useRef } from 'react'
import { BookmarkPlus, Clapperboard, Plus, Trash2, RotateCcw, Box } from 'lucide-react'
import { Btn, Dialog, Select, Color, Toggle, NumberBox, cx } from './common'
import { useStudio, st, call } from './state'
import { MotionDemo, Sample } from './Sample'
import { materials } from '../render/stage'
import { type Values, type Asset, type Entry, id } from '../shared/model'
import {
  makeFinish,
  applyFinish,
  sameMesh,
  studioShot,
  finishSequence,
  type Choice,
  type Finish,
} from '../shared/finishes'
import { available } from '../shared/edit'

export async function exportModel() {
  const c = st.first
  if (!c || !['scene', 'model'].includes(c.kind)) return
  st.stop()
  const { head, seq, assets } = st
  await st.work(tr('現在のポーズをGLBに保存中'), async () => {
    const { modelExport } = await import('../render/model-export')
    const data = await modelExport(c, head, seq.fps, assets)
    const a: Asset = await call('modelExport', { asset: c.asset, name: c.name, data })
    st.notice(a.name + tr(' を素材に保存しました'))
  })
}

export function LookDialog() {
  const u = useStudio(),
    c = u.first!,
    s = u.seq
  const [key, choose] = useState(''),
    [color, edit] = useState(''),
    [value, rename] = useState('')
  const [partial, partOnly] = useState(false),
    [saving, lock] = useState(false),
    [error, fail] = useState('')
  const [items, list] = useState<Finish[]>([]),
    [seconds, speed] = useState(2),
    [caption, labels] = useState(true)
  const current = useRef({ project: u.current, seq: s.id, clip: c.id })
  const part = partial && u.part >= 0 ? u.part : -1
  const choices: Choice[] = useMemo(() => {
    const other = u.doc.sequences.flatMap(seq =>
      seq.clips
        .filter(x => (seq.id !== s.id || x.id !== c.id) && sameMesh(c, x))
        .map(x => ({
          id: 'clip/' + seq.id + '/' + x.id,
          name: seq === s ? x.name : seq.name + ' / ' + x.name,
          clip: x,
        })),
    )
    const saved = u.library.entries.flatMap(e =>
      e.type === 'preset' && !e.trash && sameMesh(c, e.data)
        ? [{ id: 'saved/' + e.id, name: e.name, clip: e.data }]
        : [],
    )
    const presets = u.library.entries.flatMap(e =>
      e.type === 'material' && !e.trash
        ? [{ id: 'material/' + e.id, name: e.name, material: e.data as Values }]
        : [],
    )
    const catalog = Object.entries(materials).map(([id, material]) => ({ id, name: tr(id), material }))
    return [
      { id: 'original', name: tr('現在の仕上げ'), clip: c },
      ...saved,
      ...other,
      ...presets,
      ...catalog,
    ]
  }, [u.doc, s, c, u.library, u.prefs.language])
  const selected = choices.find(v => v.id === key) || choices[1] || choices[0]
  const after = useMemo(() => makeFinish(c, selected, part, color), [c, selected, part, color])
  const left = useMemo(() => studioShot(c), [c])
  const right = useMemo(() => studioShot(after), [after])
  const shown = String(after.parts?.[part]?.color ?? after.p.color ?? '#ffffff')
  const canEdit = () =>
    available(u.seq, c) &&
    u.current === current.current.project &&
    c.id === current.current.clip &&
    s.id === current.current.seq
  const name = (value.trim() || (selected.id === 'original' ? c.name : selected.name)).slice(0, 140)
  const select = (v: string) => {
    choose(v)
    edit('')
    rename('')
    fail('')
  }
  const mark = async () => {
    if (saving || !canEdit()) return
    try {
      fail('')
      lock(true)
      const data = { ...after, name, sourceLayout: { w: s.w, h: s.h, fps: s.fps } }
      const e = await call<Entry>('entry', { id: id(), type: 'preset', name, data })
      select('saved/' + e.id)
      partOnly(false)
      u.notice(name + tr(' をライブラリに追加しました'))
    } catch (e) {
      fail(String(e))
    } finally {
      lock(false)
    }
  }
  const applyNow = () => {
    if (!canEdit()) return
    u.update(item => applyFinish(item, after), '仕上げを適用')
    u.show()
  }
  const create = () => {
    if (!canEdit()) return
    const seq = finishSequence(s, items, seconds, caption)
    u.edit((_, d) => {
      d.sequences.push(seq)
      d.active = seq.id
    }, 'バリエーション')
    u.show()
    u.seek(0)
    u.select(seq.clips[0])
  }
  const cache = useMemo(() => id(), [c, part, u.library])
  const [count, expand] = useState(20)
  const posters = useMemo(
    () =>
      choices
        .slice(0, count)
        .map(choice => ({ choice, template: studioShot(makeFinish(c, choice, part)) })),
    [choices, count, c, part],
  )
  const add = () => {
    list(a => [...a, { name, data: structuredClone(after) }])
    rename('')
  }
  return (
    <Dialog
      title={tr('仕上げを比較')}
      size="large"
      actions={
        <>
          <Btn icon={Plus} disabled={saving || !canEdit()} onClick={add}>
            {tr('動画に追加')}
          </Btn>
          {items.length > 0 && (
            <Btn icon={Clapperboard} disabled={items.length < 2 || saving || !canEdit()} onClick={create}>
              {tr('別シーケンスを作成')} ({items.length})
            </Btn>
          )}
          <div className="spacer" />
          <Btn onClick={() => u.show()}>{tr('キャンセル')}</Btn>
          <Btn className="primary" disabled={saving || !canEdit()} onClick={applyNow}>
            {tr('この仕上げを適用')}
          </Btn>
        </>
      }
    >
      <div className="lookGrid">
        <div className="lookPair">
          <div>
            <div className="row">
              <h4>{tr('現在の仕上げ')}</h4>
              {u.part >= 0 && (
                <>
                  <span className="spacer" />
                  <small>{tr('選択した部品のみ')}</small>
                  <Toggle label={tr('選択した部品のみ')} value={partial} onChange={partOnly} />
                </>
              )}
            </div>
            <div className="samplePlayer">
              <MotionDemo template={left} paired large />
            </div>
          </div>
          <div>
            <div className="row">
              <Select
                label={tr('比較する仕上げ')}
                value={selected.id}
                onChange={select}
                options={Object.fromEntries(choices.map(v => [v.id, v.name]))}
              />
            </div>
            <div className="samplePlayer">
              <MotionDemo template={right} paired large />
            </div>
          </div>
        </div>
        <div className="lookOptions scroll">
          {posters.map(({ choice, template }) => (
            <button
              type="button"
              key={choice.id}
              aria-pressed={choice.id === selected.id}
              className={cx('lookTile', choice.id === selected.id && 'active')}
              onClick={() => select(choice.id)}
            >
              <span className="sample">
                <Sample template={template} cacheKey={cache + '/' + choice.id}>
                  <Box size={20} />
                </Sample>
              </span>
              <span className="truncate">{choice.name}</span>
            </button>
          ))}
          {count < choices.length && <Btn onClick={() => expand(n => n + 20)}>{tr('さらに表示')}</Btn>}
        </div>
        <div className="lookControls row">
          <Color value={shown} onChange={edit} />
          <Btn small icon={RotateCcw} disabled={!color} label={tr('色を戻す')} onClick={() => edit('')} />
          <input
            aria-label={tr('仕上げの名前')}
            maxLength={140}
            value={value}
            placeholder={name}
            onChange={e => rename(e.target.value)}
          />
          <Btn className="saveLook" icon={BookmarkPlus} disabled={saving || !canEdit()} onClick={mark}>
            {tr('演出に登録')}
          </Btn>
        </div>
        {items.length > 0 && (
          <div className="lookReel">
            <div className="row">
              <h4>{tr('バリエーション')}</h4>
              <div className="spacer" />
              <small>{tr('名前を表示')}</small>
              <Toggle label={tr('名前を表示')} value={caption} onChange={labels} />
              <NumberBox
                label={tr('秒数')}
                value={seconds}
                step={0.5}
                min={0.5}
                max={60}
                onChange={speed}
              />
            </div>
            <div className="row scroll">
              {items.map((v, i) => (
                <Btn
                  small
                  key={i}
                  icon={Trash2}
                  label={tr('削除') + ' ' + (i + 1) + ' ' + v.name}
                  onClick={() => list(a => a.filter((_, j) => i !== j))}
                >
                  {i + 1}　{v.name}
                </Btn>
              ))}
            </div>
            {items.length === 1 && (
              <small>{tr('次の仕上げを選んで「動画に追加」を押してください。')}</small>
            )}
          </div>
        )}
        {!canEdit() && <p className="warn">{tr('対象が変わりました。選び直してください')}</p>}
        {error && <p className="warn">{error}</p>}
      </div>
    </Dialog>
  )
}
