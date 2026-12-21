import { useRef, useState, useEffect } from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  Clapperboard,
  Columns3,
  Paperclip,
  Play,
  Settings2,
  X,
} from 'lucide-react'
import { Btn, cx, Dialog, Select, Toggle } from './common'
import { useStudio } from './state'
import { tr, getLanguage } from '../shared/locale'
import { id } from '../shared/model'
import { photoAd, privatePhotos } from '../shared/product'
import { canCompare, materialPrompt, holdForProposal } from '../shared/creative'
import { ExamplePlayer, examples, feature, type Example } from './Tour'
import { msg, ModeButton, submitCreative } from './Creative'
import { route } from '../shared/providers'

const frames: Record<string, [number, number]> = {
  wide: [1920, 1080],
  vertical: [1080, 1920],
  square: [1080, 1080],
}
const films = [examples[1], feature, examples[2], examples[0], examples[3]]
function label(item: Example) {
  if (item.id === 'feature') return msg('サービス・新機能', 'Service launch')
  if (item.id === 'edit') return msg('持ち込み素材', 'My footage')
  return item.name[getLanguage() === 'ja' ? 0 : 1]
}
function like(item: Example) {
  return {
    product: msg(
      'この商品のかっこいい広告作って。15秒で、写真の特徴が一番伝わる見せ方にして。',
      'Make a stylish 15-second ad that shows off the product in my photos.',
    ),
    feature: msg(
      'このサービスの新機能を紹介する動画を24秒で作って。操作から結果までを実際の画面で見せて。',
      'Create a 24-second feature launch showing the real interface from action to result.',
    ),
    edit: msg(
      'この素材の見せ場をつないで、自然な流れのある短い動画を作って。',
      'Edit the highlights of this footage into a short film with a natural flow.',
    ),
    world: item.suggestion[getLanguage() === 'ja' ? 0 : 1],
    explain: item.suggestion[getLanguage() === 'ja' ? 0 : 1],
  }[item.id]
}
export function Start() {
  const u = useStudio(),
    input = u.launch,
    ja = getLanguage() === 'ja'
  const area = useRef<HTMLTextAreaElement>(null),
    file = useRef<HTMLInputElement>(null)
  const [sample, setSample] = useState<Example>(),
    [muted, mute] = useState(true)
  const [over, hover] = useState(false)
  const [expanded, expand] = useState(localStorage.getItem('startCollapsed') !== '1')
  const update = (patch: Partial<typeof input>) => {
    Object.assign(input, patch)
    u.bump()
  }
  const add = (incoming: File[]) => {
    const list = [...input.files]
    for (const v of incoming)
      if (!list.some(f => f.name === v.name && f.size === v.size && f.lastModified === v.lastModified))
        list.push(v)
    update({ files: list })
  }
  useEffect(() => {
    const receive = (e: DragEvent) => {
      if (!e.dataTransfer?.files.length || u.page !== 'home' || u.modal || e.defaultPrevented) return
      if (!(e.target instanceof Element) || !e.target.closest('.startScroll')) return
      e.preventDefault()
      e.stopPropagation()
      hover(false)
      if (input.starting) return
      expand(true)
      add(Array.from(e.dataTransfer.files))
      requestAnimationFrame(() => {
        area.current?.scrollIntoView({ block: 'nearest' })
        area.current?.focus()
      })
    }
    document.addEventListener('drop', receive, true)
    return () => document.removeEventListener('drop', receive, true)
  }, [u, input])
  const prompt =
    input.text.trim() ||
    (input.files.length ? (ja ? materialPrompt : 'Make a great short video with these materials.') : '')
  const wantsPlan = holdForProposal(prompt)
  const kinds = input.files.map(f =>
    f.type.startsWith('image/') || /\.(png|jpe?g|webp|heic|avif|tiff)$/i.test(f.name) ? 'image' : 'file',
  )
  const ad = photoAd(prompt, 'direct', 'all', 0, kinds)
  const local = input.local || privatePhotos(prompt)
  const blockedLocal = local && !ad && input.files.length > 0
  const compare = canCompare(prompt, 'direct', { type: 'all' }, 0, input.files.length)
  const begin = async (choose = false) => {
    if (!prompt || input.starting || blockedLocal || (choose && !compare)) return
    const files = input.files.slice(),
      [w, h] = frames[input.format]
    const section = u.management.sections.find(s => s.id === u.sectionFilter && !s.archived)?.id
    const baseName = files[0]?.name?.replace(/\.[^.]+$/, '')
    const title = (
      baseName ? (ad ? baseName + msg(' の広告', ' ad') : baseName) : prompt.replace(/[\r\n]+/g, ' ')
    ).slice(0, 38)
    const sid = id()
    const preventUpload = local
    update({ starting: true })
    try {
      const doc = await u.create(title || tr('名称未設定'), w, h, 30, undefined, section)
      const key = doc.id,
        composer = u.composer(key, sid)
      u.sessionIds[key] = sid
      Object.assign(composer, {
        text: prompt,
        scope: 'all',
        mode: wantsPlan ? 'plan' : 'direct',
        localAd: preventUpload,
        sending: true,
      })
      u.right = 'AI'
      if (!u.simple) u.arrange({ hideRight: false })
      u.bump()
      try {
        const assets = files.length ? await u.import(files) : []
        if (!assets || (files.length && !assets.length)) return
        const fileIds = [...new Set(assets.map(a => a.id))]
        composer.files = fileIds
        if (!fileIds.length && files.length) return
        if (
          u.current !== key ||
          u.page !== 'editor' ||
          u.sessionIds[key] !== sid ||
          u.history.dirty ||
          u.history.saving
        ) {
          u.notice(
            msg('素材を読み込み、元のプロジェクトに依頼を残しました', 'Draft kept in the original project'),
          )
          return
        }
        const account = u.aiInfo && route(u.aiInfo.config, key, sid, 'edit').provider
        const isAd = photoAd(
          prompt,
          composer.mode,
          'all',
          0,
          assets.map(a => a.kind),
        )
        if (preventUpload && !isAd && fileIds.length) return
        // An API route must be explicitly submitted from the editor, where pricing is visible.
        if (!isAd && (account === 'api' || u.aiInfo?.config.fallback === 'auto')) {
          u.notice(
            msg(
              '料金と接続先を確認して、チャットから送信してください',
              'Review the provider and cost in chat before sending',
            ),
          )
          return
        }
        if (!preventUpload && account !== 'api') await u.readyForAI()
        if (!isAd && !u.connection?.ok) {
          u.notice(msg('依頼を残しました。AIの接続後に送信できます', 'Draft saved. Connect AI to send it.'))
          if (u.current === key && !u.modal) u.show('setup')
          return
        }
        if (
          u.current !== key ||
          u.sessionIds[key] !== sid ||
          u.page !== 'editor' ||
          u.doc.rev !== doc.rev ||
          composer.text !== prompt
        )
          return
        composer.localAd = isAd && (preventUpload || account === 'api' || !u.connection?.ok)
        composer.sending = false
        update({ text: '', files: [], local: false })
        await submitCreative(composer, {
          project: key,
          session: sid,
          revision: doc.rev,
          head: 0,
          mode: wantsPlan ? 'plan' : 'direct',
          access: wantsPlan ? 'read' : u.editAccess,
          scope: { type: 'all' },
          fileIds,
          model: doc.model ?? u.prefs.model,
          effort: doc.effort ?? u.prefs.effort,
          localAd: composer.localAd,
          compare: choose,
          prompt,
        })
      } finally {
        composer.sending = false
        u.bump()
      }
    } catch (e) {
      u.fail(e)
    } finally {
      update({ starting: false })
    }
  }
  return (
    <section className="homeStart">
      <div className="introTitle">
        <button
          className="introToggle subtle"
          aria-expanded={expanded}
          onClick={() => {
            localStorage.setItem('startCollapsed', expanded ? '1' : '0')
            expand(!expanded)
          }}
        >
          <ChevronDown size={17} />
          {expanded
            ? msg('今日は何を作りますか？', 'What will you make today?')
            : msg('新しい動画を作る', 'Create a video')}
        </button>
        <span className="spacer" />
        <ModeButton />
        <Btn icon={Settings2} onClick={() => u.show('setup')}>
          {msg('初期設定', 'Setup')}
        </Btn>
      </div>
      {expanded && (
        <>
          <div
            className={cx('startComposer', over && 'over')}
            onDragOver={e => {
              e.preventDefault()
              if (e.dataTransfer.types.includes('Files')) hover(true)
            }}
            onDragLeave={e => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hover(false)
            }}
            onDrop={e => {
              e.preventDefault()
              e.stopPropagation()
              hover(false)
              if (!input.starting) add(Array.from(e.dataTransfer.files))
            }}
          >
            <input
              ref={file}
              type="file"
              multiple
              hidden
              onChange={e => {
                add(Array.from(e.target.files || []))
                e.target.value = ''
              }}
            />
            {input.files.length > 0 && (
              <div className="startFiles">
                {input.files.map((f, i) => (
                  <Btn
                    key={i}
                    small
                    icon={X}
                    disabled={input.starting}
                    label={f.name + tr('を外す')}
                    onClick={() => update({ files: input.files.filter((_, j) => j !== i) })}
                  >
                    <span>{f.name}</span>
                  </Btn>
                ))}
              </div>
            )}
            <textarea
              aria-label={msg('作りたい動画', 'Describe your video')}
              ref={area}
              rows={2}
              value={input.text}
              disabled={input.starting}
              placeholder={
                over
                  ? msg('ここにドロップ', 'Drop here')
                  : input.files.length
                    ? msg('素材だけでもおまかせできます', 'We can start with just your footage')
                    : msg(
                        '写真や動画をここにドロップ。「この商品のかっこいい広告作って」',
                        'Drop photos or video here. Try “Make a stylish ad for this product.”',
                      )
              }
              onChange={e => update({ text: e.target.value })}
              onKeyDown={e => {
                if (
                  e.metaKey &&
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.repeat &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault()
                  void begin()
                }
              }}
            />
            <div className="startActions">
              <Btn icon={Paperclip} disabled={input.starting} onClick={() => file.current?.click()}>
                {msg('素材を追加', 'Add media')}
              </Btn>
              <Select
                label={msg('画面の向き', 'Aspect ratio')}
                value={input.format}
                options={{
                  wide: msg('横 16:9', 'Wide 16:9'),
                  vertical: msg('縦 9:16', 'Vertical 9:16'),
                  square: msg('正方形', 'Square'),
                }}
                onChange={format => update({ format })}
              />
              {(ad || input.local) && (
                <label className="privateAd">
                  <Toggle value={local} label={tr('端末内のみ')} onChange={v => update({ local: v })} />
                  {tr('端末内のみ')}
                </label>
              )}
              <span className="spacer" />
              {compare && (
                <Btn
                  icon={Columns3}
                  disabled={input.starting || blockedLocal}
                  onClick={() => void begin(true)}
                >
                  {msg('3案を比較', 'Compare 3')}
                </Btn>
              )}
              <Btn
                icon={ArrowUp}
                className="primary"
                disabled={!prompt || input.starting || blockedLocal}
                onClick={() => void begin()}
              >
                {wantsPlan ? msg('提案をもらう', 'Get a proposal') : msg('おまかせで作る', 'Create for me')}
              </Btn>
            </div>
            {blockedLocal && (
              <small className="warn">
                {msg(
                  '端末内のみでの自動制作は商品広告に対応しています。写真を1〜12枚添えて「広告を作って」と入力してください。',
                  'For on-device creation, attach 1–12 photos and request a product ad.',
                )}
              </small>
            )}
          </div>
          <div className="startGallery">
            {films.map(v => (
              <button
                key={v.id}
                className={'watchSample ' + v.id}
                onClick={() => {
                  mute(true)
                  setSample(v)
                }}
                type="button"
                aria-label={label(v)}
              >
                <video
                  muted
                  loop
                  playsInline
                  preload="none"
                  poster={'tour-' + v.id + '.jpg'}
                  src={'tour-' + v.id + '.webm'}
                  onMouseEnter={e => {
                    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
                      void e.currentTarget.play().catch(() => {})
                  }}
                  onMouseLeave={e => {
                    e.currentTarget.pause()
                    if (e.currentTarget.readyState) e.currentTarget.currentTime = 0
                  }}
                />
                <div>
                  <Play size={12} />
                  {label(v)} <small>{v.duration}s</small>
                </div>
              </button>
            ))}
          </div>
        </>
      )}
      {sample && (
        <Dialog
          title={label(sample)}
          size="sampleLaunch"
          close={() => setSample(undefined)}
          actions={
            <>
              <Btn icon={Clapperboard} onClick={() => setSample(undefined)}>
                {msg('一覧に戻る', 'All examples')}
              </Btn>
              <span className="spacer" />
              <Btn
                icon={Check}
                className="primary"
                onClick={() => {
                  update({ text: like(sample), format: sample.id === 'explain' ? 'vertical' : 'wide' })
                  setSample(undefined)
                  requestAnimationFrame(() => area.current?.focus())
                }}
              >
                {msg('この動画のように作る', 'Make a video like this')}
              </Btn>
            </>
          }
        >
          <div className="sampleBody scroll">
            <ExamplePlayer item={sample} ja={ja} muted={muted} mute={mute} />
            <div>
              <strong>{msg('作例の依頼文', 'Example brief')}</strong>
              <p>{sample.suggestion[ja ? 0 : 1]}</p>
            </div>
            {sample.id === 'product' && (
              <small>
                {msg(
                  'あなたの商品写真を使う15秒の広告用に、依頼文を調整します。',
                  'We will adapt the brief for a 15-second ad with your own photos.',
                )}
              </small>
            )}
          </div>
        </Dialog>
      )}
    </section>
  )
}
