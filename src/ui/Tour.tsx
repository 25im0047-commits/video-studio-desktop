import { tr, getLanguage } from '../shared/locale'
import { useState, useEffect, useRef } from 'react'
import {
  ArrowUpRight,
  ArrowUp,
  Plus,
  Play,
  Download,
  Check,
  Pause,
  Volume2,
  VolumeX,
  RotateCcw,
} from 'lucide-react'
import { Btn, Dialog, Field, Toggle } from './common'
import { call, api, useStudio } from './state'

export function PrivacyCard() {
  const [icon, setIcon] = useState('')
  useEffect(() => {
    void api.call('appIcon', null).then(setIcon)
  }, [])
  return (
    <main className="privacyCard">
      <header>⠿　VIDEO STUDIO</header>
      <div
        draggable={!!icon}
        onDragStart={e => {
          e.preventDefault()
          api.dragStudio()
        }}
      >
        {icon && <img src={icon} draggable={false} width="92" alt="VIDEO STUDIO" />}
        <strong>ここをドラッグ →</strong>
      </div>
      <small>「フルディスクアクセス」の一覧にドロップしてオンにします。</small>
      <Btn onClick={() => window.close()}>編集画面に戻る</Btn>
    </main>
  )
}
export const examples = [
  {
    id: 'world',
    duration: 6,
    name: ['リアルな風景', 'Realistic scenes'],
    suggestion: [
      '原生林を抜けて、雪山と湖を見渡す一人称の動画を作って。',
      'Walk out of a forest and look across a lake at snowcapped peaks.',
    ],
    caption: ['森の向こうへ', 'Beyond the forest'],
  },
  {
    id: 'product',
    duration: 30,
    name: ['製品紹介・EC', 'Product video'],
    suggestion: [
      '動画編集ソフトの紹介CMを30秒で。編集画面からスニーカーが飛び出し、最後はロゴで締めて。',
      'Make a 30-second video editor ad. Bring a sneaker out of the timeline and finish on the logo.',
    ],
    caption: ['編集に、もっと自由を。', 'Freedom to edit'],
  },
  {
    id: 'explain',
    duration: 31,
    name: ['解説動画', 'Explainer'],
    suggestion: [
      '「火星の夕焼けはどっち？」を二択で出題して、地球との違いを図と写真で解説する縦動画にして。',
      'Make a vertical quiz about sunsets on Mars and Earth using photos and diagrams.',
    ],
    caption: ['火星の空のひみつ', 'The Martian sky'],
  },
  {
    id: 'edit',
    duration: 6,
    name: ['自分の素材を編集', 'Edit my footage'],
    suggestion: [
      'ジャンルは自由です。「手動編集」で動画や写真を読み込み、使う部分を選べます。',
      'Any genre works. In the manual editor, import a clip or photo and choose which part to use.',
    ],
    caption: ['光の稜線', 'The ridge of light'],
  },
] as const

export const feature = {
  id: 'feature',
  duration: 24,
  name: ['写真からCMへ', 'Photos to ads'],
  suggestion: [
    '商品写真からCMを作れる新機能を24秒で紹介して。写真を添えて、編集画面からスピーカーのCMへつないで。',
    'Show how photos become a speaker ad in a 24-second feature demo. Include the timeline.',
  ],
  caption: ['音を、連れ出そう。', 'Take your music along.'],
} as const

export type Example = (typeof examples)[number] | typeof feature

export function ExamplePlayer({
  item,
  ja,
  muted,
  mute,
}: {
  item: Example
  ja: boolean
  muted: boolean
  mute: (value: boolean) => void
}) {
  const sound = item.id === 'product' || item.id === 'feature' || item.id === 'explain'
  const [time, setTime] = useState(0)
  const seconds = (t: number) => '0:' + String(Math.floor(t)).padStart(2, '0')
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState(false)
  const title = item.name[ja ? 0 : 1]
  const toggle = () => {
    const el = video.current
    if (!el) return
    if (el.paused) void el.play().catch(() => setError(true))
    else el.pause()
  }
  return (
    <div className="tourPlayer">
      <video
        ref={video}
        muted={!sound || muted}
        playsInline
        onTimeUpdate={e => setTime(Math.min(item.duration, e.currentTarget.currentTime))}
        preload="metadata"
        aria-label={title}
        poster={'tour-' + item.id + '.jpg'}
        src={'tour-' + item.id + '.webm'}
        onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => setError(true)}
      />
      <div className="sampleControls">
        <Btn
          className="samplePlay"
          icon={playing ? Pause : Play}
          onClick={toggle}
          disabled={error}
          label={playing ? (ja ? '作例を一時停止' : 'Pause sample') : ja ? '作例を再生' : 'Play sample'}
        >
          {error
            ? ja
              ? '再生できません'
              : 'Cannot play'
            : playing
              ? ja
                ? '一時停止'
                : 'Pause'
              : ja
                ? '作例を再生'
                : 'Play sample'}
        </Btn>
        <input
          type="range"
          min={0}
          max={item.duration}
          step={0.1}
          value={time}
          aria-label={ja ? '作例の再生位置' : 'Sample position'}
          aria-valuetext={seconds(time)}
          disabled={error}
          onChange={e => {
            const el = video.current
            if (!el) return
            el.currentTime = e.currentTarget.valueAsNumber
            setTime(el.currentTime)
          }}
        />
        <span>
          {seconds(time)} / {seconds(item.duration)}
        </span>
        {sound && (
          <Btn
            icon={muted ? VolumeX : Volume2}
            label={muted ? (ja ? '音を出す' : 'Unmute') : ja ? '消音' : 'Mute'}
            onClick={() => mute(!muted)}
          />
        )}
      </div>
    </div>
  )
}

function PracticeClip({
  item,
  ja,
  start,
  title,
  play,
  replay,
  step,
  next,
}: {
  item: Example
  ja: boolean
  start: number
  title: string
  play: number
  replay: (n: number) => void
  step: number
  next: (n: number) => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const track = useRef<HTMLSpanElement>(null)
  const [failed, setFailed] = useState(false)
  const editing = item.id === 'edit'
  useEffect(() => {
    const el = video.current
    if (!el) return
    let active = true
    let frame = 0
    const tick = () => {
      const progress = Math.min(1, Math.max(0, (el.currentTime - start) / 3))
      track.current?.style.setProperty('--progress', String(progress))
      if (progress >= 1 || el.ended) {
        el.pause()
        if (el.currentTime > start + 3) el.currentTime = start + 3
        return
      }
      if (active) frame = requestAnimationFrame(tick)
    }
    el.pause()
    el.currentTime = start
    if (step === 3)
      void el
        .play()
        .then(() => {
          if (active) tick()
        })
        .catch(() => {
          if (active) setFailed(true)
        })
    return () => {
      active = false
      cancelAnimationFrame(frame)
      el.pause()
    }
  }, [step, play, start])
  return (
    <>
      <div className="practice practiceClip">
        <video
          ref={video}
          muted
          playsInline
          preload="auto"
          src={'tour-' + item.id + '.webm'}
          poster={'tour-' + item.id + '.jpg'}
          aria-label={item.name[ja ? 0 : 1]}
          onError={() => setFailed(true)}
        />
        {!editing && (
          <strong key={play} className={step === 3 ? 'demoPlay' : ''}>
            {title}
          </strong>
        )}
      </div>
      {failed && (
        <p role="alert">
          {ja
            ? 'この作例を再生できません。戻って別の作例を選べます。'
            : 'Playback failed. Go back to try another example.'}
        </p>
      )}
      <div className="row demoTrack">
        <Btn
          label={tr('練習再生')}
          icon={step === 3 ? RotateCcw : Play}
          className={step === 2 ? 'cue primary' : ''}
          onClick={() => {
            replay(play + 1)
            next(3)
          }}
        >
          {step === 3 ? (ja ? 'もう一度' : 'Replay') : ja ? '再生' : 'Play'}
        </Btn>
        <span ref={track} key={play} className={'truncate ' + (step === 3 ? 'demoRunning' : '')}>
          {editing ? item.caption[ja ? 0 : 1] : title}　3s
        </span>
        {step === 3 && (
          <Btn className="primary cue" icon={Download} onClick={() => next(4)}>
            {tr('書き出し')}
          </Btn>
        )}
      </div>
    </>
  )
}

export function Tour() {
  const ja = getLanguage() === 'ja'
  const lang = ja ? 0 : 1
  const [choice, select] = useState(0)
  const [muted, mute] = useState(false)
  const [featureSelected, setFeature] = useState(false)
  const product = examples[choice].id === 'product'
  const item = product && featureSelected ? feature : examples[choice]
  const editing = item.id === 'edit'
  const [play, replay] = useState(0)
  const u = useStudio()
  const [step, next] = useState(0),
    [title, write] = useState<string>(item.caption[lang]),
    [start, trim] = useState(0),
    [icon, setIcon] = useState('')
  const segment = useRef<HTMLVideoElement>(null)
  const choices = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (step === 0) choices.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus()
  }, [step])
  useEffect(() => {
    if (step === 1 && editing && segment.current) segment.current.currentTime = start
  }, [step, editing, start])
  const close = () => {
    u.show()
    void u.prefsSet({ guided: true }).catch(u.fail)
  }
  useEffect(() => {
    void call('appIcon').then(setIcon).catch(u.fail)
  }, [])
  const send = () => {
    if (editing || title.trim()) {
      replay(0)
      next(2)
    }
  }
  const permissions = step === 4
  const headings = ja
    ? [
        'どんな動画を作ってみたいですか？',
        editing ? '見本の動画から、使いたい3秒を選ぶ' : '作例に重ねるタイトルを送る',
        editing ? '再生して、切り取った範囲を確認' : '再生して、タイトルの動きを確認',
        '仕上がったら書き出し',
      ]
    : [
        'What would you like to make?',
        editing ? 'Choose three seconds of the sample' : 'Send a title for your sample',
        editing ? 'Play your selection' : 'Play the clip to see your title',
        'Export when ready',
      ]
  return (
    <Dialog
      title={permissions ? tr('制作の権限') : tr('はじめての VIDEO STUDIO　') + (step + 1) + ' / 4'}
      close={close}
      size={'tour ' + (step === 0 ? 'tourGallery' : permissions ? 'tourPermissions' : 'tourPractice')}
      actions={
        <>
          {step > 0 && <Btn onClick={() => next(step - 1)}>{tr('戻る')}</Btn>}
          <span className="spacer" />
          {permissions ? (
            <>
              <Btn
                onClick={() => {
                  close()
                  u.show('settings', 3)
                }}
              >
                {ja ? '音楽・3Dの接続設定' : 'Connect music and 3D'}
              </Btn>
              <Btn className="primary" onClick={close}>
                {tr('完了')}
              </Btn>
            </>
          ) : (
            <Btn className="subtle" onClick={() => next(4)}>
              {tr('練習をスキップ')}
            </Btn>
          )}
          {step === 0 && (
            <Btn className="primary" icon={Plus} onClick={() => next(1)}>
              {tr('新規プロジェクト')}
            </Btn>
          )}
        </>
      }
    >
      <div className="tourBody scroll">
        {permissions ? (
          <div className="form">
            <div className="between tourSetup">
              <strong>{ja ? 'まずは使える機能を確認' : 'Check what is ready'}</strong>
              <Btn
                onClick={() => {
                  close()
                  u.show('setup')
                }}
              >
                {ja ? '初期設定を開く' : 'Open setup'}
              </Btn>
            </div>
            {u.simple && (
              <small>
                {ja
                  ? 'かんたん編集では、制作AIの作業場所をプロジェクトの作業フォルダに限定します。'
                  : 'Simple mode limits AI editing to the working folder.'}
              </small>
            )}
            <Field name={tr('ネットアクセス')}>
              <Toggle
                label={tr('ネットアクセス')}
                value={u.prefs.network}
                onChange={network => u.prefsSet({ network }).catch(u.fail)}
              />
            </Field>
            {u.prefs.network && (
              <Field name={tr('フルアクセス（全作品）')}>
                <Toggle
                  label={tr('フルアクセス')}
                  value={u.full}
                  onChange={fullAccess => u.prefsSet({ fullAccess }).catch(u.fail)}
                />
              </Field>
            )}
            <p>
              {tr(
                'フルアクセス中は制作AIが個別の承認なしでMacのファイル変更やコマンド実行を行えます。相談は読み取り専用です。',
              )}
            </p>
            <h3>{tr('Macの設定　·　必要な場合のみ')}</h3>
            <Field name={tr('ファイルとフォルダ')}>
              <Btn
                icon={ArrowUpRight}
                label={tr('ファイルとフォルダを開く')}
                onClick={() => call('privacy', 'files').catch(u.fail)}
              />
            </Field>
            <small>{tr('素材を開けない場合は、一覧で必要なフォルダを許可します。')}</small>
            <div className="row">
              {icon && (
                <img
                  width="66"
                  height="66"
                  draggable
                  src={icon}
                  alt="VIDEO STUDIO"
                  onDragStart={e => {
                    e.preventDefault()
                    api.dragStudio()
                  }}
                />
              )}
              <strong>{tr('フルディスクアクセス')}</strong>
              <span className="spacer" />
              <Btn
                icon={ArrowUpRight}
                label={tr('フルディスクアクセスを開く')}
                onClick={() => call('privacy', 'all').catch(u.fail)}
              />
            </div>
            <small>
              {ja
                ? '通常は不要です。↗ で設定を開き、小窓のアイコンを一覧にドラッグしてください。「＋」でも追加できます。'
                : 'Optional. Open Settings with ↗ and drag the icon from the floating window into the list.'}
            </small>
          </div>
        ) : (
          <>
            <div className="tourHeading">
              <h2>{headings[step]}</h2>
              {step === 0 && product && (
                <div
                  className="segment"
                  role="group"
                  aria-label={ja ? '製品紹介の作例' : 'Product examples'}
                >
                  {[false, true].map(isFeature => (
                    <Btn
                      key={String(isFeature)}
                      active={featureSelected === isFeature}
                      aria-pressed={featureSelected === isFeature}
                      onClick={() => {
                        if (featureSelected === isFeature) return
                        setFeature(isFeature)
                        write((isFeature ? feature : examples[choice]).caption[lang])
                      }}
                    >
                      {isFeature ? (ja ? '新機能紹介' : 'Feature launch') : ja ? 'ブランドCM' : 'Brand ad'}
                    </Btn>
                  ))}
                </div>
              )}
            </div>
            {step === 0 ? (
              <>
                <div className="tourSamples">
                  <div
                    ref={choices}
                    className="tourChoices"
                    role="group"
                    aria-label={ja ? '動画の作例' : 'Examples'}
                  >
                    {examples.map((x, i) => (
                      <Btn
                        key={x.id}
                        aria-pressed={choice === i}
                        active={choice === i}
                        onClick={() => {
                          if (i !== choice) {
                            select(i)
                            setFeature(false)
                            write(x.caption[lang])
                            trim(0)
                          }
                        }}
                      >
                        <img
                          src={'tour-' + (choice === i ? item : x).id + '.jpg'}
                          draggable={false}
                          alt=""
                        />
                        {x.name[lang]}
                        <span className="spacer" />
                        {choice === i && <Check size={16} />}
                      </Btn>
                    ))}
                  </div>
                  <ExamplePlayer key={item.id} item={item} ja={ja} muted={muted} mute={mute} />
                </div>
                <div className="tourExample" aria-live="polite">
                  <b>{editing ? tr('手動編集') : ja ? 'AIへの依頼例' : 'Try asking'}</b>
                  <span>{item.suggestion[lang]}</span>
                </div>
              </>
            ) : step === 1 ? (
              editing ? (
                <div className="tourTrim">
                  <video
                    muted
                    playsInline
                    preload="auto"
                    ref={segment}
                    aria-label={ja ? '見本の素材' : 'Sample footage'}
                    src={'tour-' + item.id + '.webm'}
                    poster={'tour-' + item.id + '.jpg'}
                  />
                  <label>
                    {ja ? '開始位置' : 'Start'}
                    <input
                      type="range"
                      min={0}
                      max={3}
                      step={0.1}
                      autoFocus
                      value={start}
                      aria-label={ja ? '開始位置' : 'Start'}
                      onChange={e => trim(Number(e.target.value))}
                    />
                    <output>
                      {start.toFixed(1)} – {(start + 3).toFixed(1)}s
                    </output>
                  </label>
                  <Btn icon={Plus} className="primary cue" onClick={send}>
                    {ja ? '選んだ3秒を追加' : 'Add selection'}
                  </Btn>
                </div>
              ) : (
                <div className="tourComposer">
                  <img src={'tour-' + item.id + '.jpg'} alt={item.name[lang]} draggable={false} />
                  <div className="tourRequest">
                    <b>{tr('AIと制作')}</b>
                    <span>
                      {ja ? 'この文字を下からふわっと表示して' : 'Fade these words in from below'}
                    </span>
                    <textarea
                      autoFocus
                      aria-label={tr('練習タイトル')}
                      placeholder={item.caption[lang]}
                      value={title}
                      maxLength={64}
                      onChange={e => write(e.target.value)}
                      onKeyDown={e => {
                        if (
                          e.key === 'Enter' &&
                          e.metaKey &&
                          !e.nativeEvent.isComposing &&
                          e.nativeEvent.keyCode !== 229
                        ) {
                          e.preventDefault()
                          send()
                        }
                      }}
                    />
                    <Btn
                      icon={ArrowUp}
                      label={tr('練習送信')}
                      className={title.trim() ? 'primary cue' : ''}
                      disabled={!title.trim()}
                      onClick={send}
                    >
                      {ja ? '送信' : 'Send'}
                    </Btn>
                  </div>
                </div>
              )
            ) : (
              <PracticeClip
                item={item}
                title={title}
                start={editing ? start : item.id === 'feature' ? 14 : item.id === 'explain' ? 26 : 0}
                play={play}
                replay={replay}
                ja={ja}
                next={next}
                step={step}
              />
            )}
            <p className="tourHint">
              {step === 0
                ? ja
                  ? '「新規プロジェクト」で練習を始めます。AIの利用やファイルの保存はありません。'
                  : 'Start a practice project. No AI usage or files saved.'
                : step === 1
                  ? editing
                    ? ja
                      ? 'スライダーで開始位置を決めて「選んだ3秒を追加」を押します。'
                      : 'Move the slider, then choose Add selection.'
                    : ja
                      ? '例文を変えて「送信」。Enterで改行、⌘ + Enterでも送信できます。'
                      : 'Edit the title and press Send. Enter adds a line, ⌘ + Enter sends.'
                  : step === 2
                    ? ja
                      ? '下の「再生」を押すと、タイムラインに追加した3秒を確認できます。'
                      : 'Press Play below to preview the three seconds on the timeline.'
                    : ja
                      ? '練習では保存しません。実際の制作でも「書き出し」を押すまで、完成動画は作られません。'
                      : 'Practice never saves. In a project, only Export creates a finished movie.'}
            </p>
          </>
        )}
      </div>
    </Dialog>
  )
}
