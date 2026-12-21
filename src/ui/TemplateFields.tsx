import { tr } from '../shared/locale'
import { useMemo, useState } from 'react'
import { Import, RotateCcw } from 'lucide-react'
import { type Project, media, active } from '../shared/model'
import { templateSlots, type Changes, type SlotType } from '../shared/template'
import { Btn, Color, Select, Search, Toggle, cx } from './common'
import { useStudio } from './state'
const types: Record<SlotType, string> = { text: 'テキスト', asset: '素材', color: 'カラー' }
const names: Record<string, string> = {
  audio: '音声',
  image: '画像',
  model: '3D',
  video: '動画',
  texture: '環境',
  font: '書体',
}
export function TemplateFields({
  doc,
  values,
  set,
  loop,
  setLoop,
}: {
  doc: Project
  values: Changes
  set: (v: Changes) => void
  loop: boolean
  setLoop: (v: boolean) => void
}) {
  const u = useStudio(),
    s = active(doc)
  const slots = useMemo(() => templateSlots(doc, u.assets), [doc, u.assets])
  const [tab, pick] = useState<SlotType>(
    slots.find(v => v.type === 'text') ? 'text' : slots.find(v => v.type === 'asset') ? 'asset' : 'color',
  )
  const [q, search] = useState('')
  const options = useMemo(() => {
    const out: Record<string, Record<string, string>> = {}
    for (const a of u
      .picker()
      .filter(v => !v.playback)
      .sort((a, b) => b.date - a.date)) {
      const map = (out[a.kind] ??= {})
      map[a.id] =
        (a.folder ? a.folder + ' / ' : '') + a.name + (a.duration ? '　' + a.duration.toFixed(1) + 's' : '')
    }
    return out
  }, [u.assets])
  const list = slots.filter(v => v.type === tab)
  const found = list.filter(v =>
    [v.label, u.assets[v.source]?.name, v.source, values[v.id]]
      .join(' ')
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  )
  const short = slots.some(v => {
    const a = u.assets[values[v.id]]
    return a?.duration && a.duration + 1e-6 < v.duration
  })
  const newModel = slots.some(v => v.kind === 'model' && values[v.id] && values[v.id] !== v.source)
  return (
    <div className="templateFields">
      <div className="between">
        <b>{tr('差し替え')}</b>
        <small>
          {s.w} × {s.h}　{s.fps} fps　{doc.sequences.length} {tr('シーケンス')}
        </small>
      </div>
      <div className="row">
        <div className="segment">
          {(Object.keys(types) as SlotType[]).map(k => {
            const n = slots.filter(v => v.type === k).length
            return n ? (
              <Btn
                key={k}
                active={tab === k}
                onClick={() => {
                  pick(k)
                  search('')
                }}
              >
                {tr(types[k])} {n}
              </Btn>
            ) : null
          })}
        </div>
        <div className="spacer" />
        {tab === 'asset' && (
          <Btn icon={Import} onClick={() => void u.import()}>
            {tr('素材を読み込む')}
          </Btn>
        )}
        {list.length > 5 && <Search q={q} set={search} placeholder={tr('項目を検索')} />}
      </div>
      <div className="slotList" key={tab}>
        {found.map(({ id, source, label, kind, count }) => {
          const value = values[id] ?? source,
            asset = u.assets[value]
          const put = (v: string) => {
            const next = { ...values }
            if (v === source) delete next[id]
            else next[id] = v
            set(next)
          }
          const changed = source !== value
          return (
            <div key={id} className={cx('slot', changed && 'changed')}>
              <div title={label}>
                <span>{label}</span>
                <small>
                  {kind ? tr(names[kind]) + '　' : ''}
                  {count > 1 ? count + tr('か所') : tab === 'color' ? source.toUpperCase() : ''}
                </small>
              </div>
              {tab === 'text' ? (
                <textarea
                  aria-label={label}
                  rows={1}
                  maxLength={50000}
                  value={value}
                  onChange={e => put(e.target.value)}
                />
              ) : tab === 'color' ? (
                <Color value={value} onChange={put} />
              ) : (
                <>
                  {(asset?.thumb || asset?.kind === 'image') && (
                    <img
                      alt=""
                      src={media(
                        asset.id,
                        asset.thumb ? 'thumb' : asset.derived ? 'converted' : 'original',
                      )}
                    />
                  )}
                  <Select
                    label={label}
                    value={value}
                    onChange={put}
                    options={{ ...(!source ? { '': tr('なし') } : {}), ...options[kind!] }}
                  />
                </>
              )}
              <Btn
                small
                disabled={!changed}
                icon={RotateCcw}
                label={label + tr('を元に戻す')}
                onClick={() => put(source)}
              />
            </div>
          )
        })}
        {!found.length && <small>{tr('一致する項目はありません')}</small>}
      </div>
      {short && (
        <div className="row">
          <Toggle value={loop} onChange={setLoop} label={tr('短い素材をループ')} />
          {tr('短い素材をループ')}
          {!loop && <small>{tr('素材の終わりでクリップを短縮します')}</small>}
        </div>
      )}
      {newModel && <small>{tr('入れ替えたモデルの部品・面ごとの設定はリセットされます。')}</small>}
    </div>
  )
}
