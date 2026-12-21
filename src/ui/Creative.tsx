import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Pause, Play, RotateCcw, Sparkles } from 'lucide-react'
import { getLanguage } from '../shared/locale'
import { media } from '../shared/model'
import type { Request } from '../main/agent'
import type { Concept, ProductionNote } from '../shared/creative'
import { Engine } from '../render/engine'
import { api, call, st, useStudio, type Composer } from './state'
import { Btn, Dialog, cx } from './common'

export const msg = (ja: string, en: string) => (getLanguage() === 'ja' ? ja : en)

export function discard(input: Composer) {
  if (!input.preview) return
  const token = input.preview.data.token
  delete input.preview
  st.bump()
  void call('discardPreview', { token }).catch(st.fail)
}

// Called only from a button, file submission or Cmd+Enter. Never run on mount or
// in an effect: tab changes and ordinary renders must not replay a request.
export async function submitCreative(input: Composer, req: Request) {
  if (input.sending) return
  input.sending = true
  const owner = req.project
  const original = input.text
  const files = [...input.files]
  input.text = ''
  input.files = []
  st.bump()
  try {
    const before = st.projects.find(d => d.id === owner)
    const pending = st.historyFor(owner)
    const firstComparison =
      req.compare && !req.choice && before?.rev === req.revision && (pending.dirty || pending.saving)
    await st.save(owner)
    const doc = st.projects.find(d => d.id === owner)
    // Saving a pending edit advances rev. Only the first read-only preview may
    // adopt the saved rev. A previously granted choice must keep its original rev.
    if (firstComparison && doc && before?.active === doc.active) req = { ...req, revision: doc.rev }
    if (!doc || doc.rev !== req.revision)
      throw Error(
        msg(
          '編集内容が変わりました。もう一度送信してください。',
          'The edit changed. Send your request again.',
        ),
      )
    if (req.access === 'full' && st.editAccess !== 'full')
      throw Error(msg('権限が変わりました。もう一度送信してください。', 'Access changed. Send again.'))
    const result = await api.call('ai', req, owner)
    if (result?.preview) {
      input.preview = { data: result.preview, request: req }
      if (st.current !== owner || st.sessionIds[owner] !== req.session)
        st.notice(doc.name + ' · ' + msg('3案を比較できます', 'Three concepts are ready'))
    }
  } catch (e) {
    if (!input.text && !input.files.length) {
      input.text = original || req.prompt
      input.files = files.length ? files : req.fileIds
    }
    if (!String(e).includes('停止しました')) st.fail(e)
  } finally {
    input.sending = false
    st.bump()
  }
}

function beats(plan: Concept) {
  return (
    <ol className="shotList">
      {plan.beats.map((b, i) => (
        <li key={i}>
          <time>{b.at.toFixed(1)}s</time>
          <span>
            {b.action}
            {b.line ? ' ・ ' + b.line : ''}
          </span>
        </li>
      ))}
    </ol>
  )
}
export function Production({ note }: { note: ProductionNote }) {
  const { selected: p } = note
  return (
    <details className="productionNote">
      <summary>
        {msg('制作プラン', 'Production plan')} · {p.name}
      </summary>
      <small>
        {note.automatic ? msg('自動選択', 'Auto-selected') : msg('選択した案', 'Your choice')} ·{' '}
        {note.source === 'codex' ? 'Codex' : msg('端末内', 'On device')}
      </small>
      <p>
        {p.audience}　{p.idea}
      </p>
      {note.automatic && note.reason && <p>{note.reason}</p>}
      <p>
        {p.look} ／ {p.sound}
      </p>
      {beats(p)}
    </details>
  )
}

type Preview = NonNullable<Composer['preview']>
function MiniFilm({ preview, index, playing }: { preview: Preview; index: number; playing: boolean }) {
  const u = useStudio(),
    ref = useRef<HTMLCanvasElement>(null)
  const sequence = preview.data.sequences?.[index],
    concept = preview.data.options[index]
  const [fallback, fail] = useState(false)
  const [current, at] = useState(0)
  const held = useRef(0)
  useEffect(() => {
    let live = true,
      timer: ReturnType<typeof setTimeout> | undefined
    const canvas = ref.current
    const player = sequence && canvas ? new Engine(canvas, true) : undefined
    const assets = { ...u.assets }
    if (player)
      for (const [key, src] of Object.entries(preview.data.frames || {})) {
        assets[key] = { id: key, name: key, kind: 'image', ext: 'png', bytes: 0, date: 0 }
        const img = new Image()
        img.src = src
        player.images.set(media(key), img)
      }
    const start = performance.now() - held.current * 6000
    const run = async () => {
      if (!live) return
      const progress = playing ? ((performance.now() - start) % 6000) / 6000 : held.current || 0.056
      held.current = progress
      const seconds = concept.seconds * progress
      const k = Math.max(
        0,
        concept.beats.findLastIndex(b => b.at <= seconds),
      )
      at(k)
      if (player && sequence && !fallback) {
        try {
          await player.draw(sequence, Math.floor(seconds * sequence.fps), assets)
        } catch {
          if (live) fail(true)
        }
      }
      if (live && playing) timer = setTimeout(() => void run(), 80)
    }
    void run()
    return () => {
      live = false
      clearTimeout(timer)
      player?.dispose()
    }
  }, [preview, index, playing, fallback])
  const beat = concept.beats[current] || concept.beats[0]
  const picture = beat.file === undefined ? undefined : u.assets[preview.request.fileIds[beat.file]]
  const visual = picture && (picture.kind === 'image' || (picture.kind === 'video' && picture.thumb))
  const aspect = sequence ? sequence.w / sequence.h : u.seq.w / u.seq.h
  return (
    <>
      <div className={'miniMovie ' + concept.style}>
        {sequence && !fallback ? (
          <canvas
            ref={ref}
            width={Math.round(Math.min(432, 288 * aspect))}
            height={Math.round(Math.min(288, 432 / aspect))}
          />
        ) : (
          <div
            key={current}
            className="miniFrame"
            style={{ background: concept.color, aspectRatio: aspect }}
          >
            {visual && <img alt="" src={media(picture.id, picture.thumb ? 'thumb' : 'original')} />}
            <span>{beat.action}</span>
          </div>
        )}
      </div>
      <div className="beatStrip" aria-hidden="true">
        {concept.beats.map((b, i) => (
          <i
            key={i}
            style={{ flex: (concept.beats[i + 1]?.at ?? concept.seconds) - b.at }}
            data-step={i === current}
          />
        ))}
      </div>
    </>
  )
}
export function CompareConcepts({ input }: { input: Composer }) {
  const u = useStudio(),
    preview = input.preview!,
    { data, request } = preview
  const [selected, choose] = useState(data.recommended)
  const [playing, play] = useState(!matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [expired, expire] = useState(data.until <= Date.now())
  useEffect(() => {
    const t = setTimeout(() => expire(true), Math.max(data.until - Date.now(), 0))
    return () => clearTimeout(t)
  }, [data.until])
  const stale =
    expired ||
    u.current !== request.project ||
    u.sessionIds[request.project] !== request.session ||
    u.doc.rev !== request.revision ||
    u.history.dirty ||
    u.history.saving ||
    u.editAccess !== request.access
  const close = () => {
    if (!input.text && !input.files.length) {
      input.text = request.prompt
      input.files = request.fileIds
    }
    discard(input)
  }
  function apply() {
    if (input.sending || stale || !input.preview) return
    delete input.preview
    void submitCreative(input, {
      ...request,
      compare: false,
      choice: { token: data.token, index: selected },
    })
  }
  const option = data.options[selected]
  return (
    <Dialog
      title={msg('3つの演出を比較', 'Compare three concepts')}
      size="conceptPicker"
      close={close}
      actions={
        <>
          <small>{data.source === 'codex' ? 'Codex' : msg('端末内', 'On device')}</small>
          <span className="spacer" />
          <Btn icon={RotateCcw} onClick={close}>
            {msg('依頼に戻る', 'Back to brief')}
          </Btn>
          <Btn icon={Sparkles} className="primary" disabled={!!stale || input.sending} onClick={apply}>
            {msg('この案で作る', 'Make this version')}
          </Btn>
        </>
      }
    >
      <div className="conceptBody scroll">
        <div className="row">
          <small>
            {data.sequences
              ? msg(
                  '構成プレビュー · 無音、3Dの場面は元写真で表示',
                  'Storyboard · Muted, with source photos in place of 3D',
                )
              : msg(
                  '動く絵コンテ · 映像と音は選んだ後に制作します',
                  'Animated storyboards · Video and sound follow your selection',
                )}
          </small>
          <span className="spacer" />
          <Btn icon={playing ? Pause : Play} small onClick={() => play(!playing)}>
            {playing ? msg('一時停止', 'Pause') : msg('再生', 'Play')}
          </Btn>
        </div>
        <div className="conceptGrid">
          {data.options.map((p, i) => (
            <button
              key={i}
              type="button"
              aria-pressed={selected === i}
              onClick={() => choose(i)}
              className={cx('conceptCard', i === selected && 'chosen')}
            >
              <MiniFilm preview={preview} index={i} playing={playing} />
              <strong>
                {selected === i && <Check size={15} />} {p.name}
              </strong>
              {i === data.recommended && <small>{msg('おすすめ', 'Suggested')}</small>}
              <span>{p.idea}</span>
            </button>
          ))}
        </div>
        <div className="conceptDetail">
          <section>
            <b>
              {option.name} · {option.seconds}
              {msg('秒', 's')}
            </b>
            {selected === data.recommended && <p>{data.reason}</p>}
            <p>{option.audience}</p>
            <p>{option.look}</p>
            <p>{option.sound}</p>
          </section>
          {beats(option)}
        </div>
        {stale && (
          <p role="alert" className="warn">
            {msg(
              '比較の期限が切れたか、編集状態が変わりました。依頼に戻って再度比較してください。',
              'This preview is out of date. Return to the brief to compare again.',
            )}
          </p>
        )}
      </div>
    </Dialog>
  )
}
export function ModeButton() {
  const u = useStudio()
  return (
    <Btn
      className="modeButton"
      label={
        u.simple
          ? msg('詳細編集に切り替え', 'Switch to Pro')
          : msg('かんたん編集に切り替え', 'Switch to simplified editing')
      }
      onClick={() => u.changeMode(!u.simple)}
    >
      {u.simple ? msg('かんたん', 'Simple') : 'Pro'} <ChevronRight size={12} />
    </Btn>
  )
}
