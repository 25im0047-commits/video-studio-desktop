import { tr } from '../shared/locale'
import { useState, useEffect, useRef } from 'react'
import {
  Mic,
  Download,
  FileUp,
  Search,
  LoaderCircle,
  Plus,
  ExternalLink,
  Sparkles,
  Square,
} from 'lucide-react'
import { st, useStudio, call } from './state'
import { Btn, Dialog, Field, NumberBox, Select, Search as Query, Toggle, Wave, Empty, cx } from './common'
import { id, size, media, type Asset, type Rights } from '../shared/model'
import { audible } from '../shared/edit'
import { encodeCues, narrationCues, timelineNarration, type SpeechText } from '../shared/captions'
import { ModelsSelect } from './AI'
import { MotionDemo } from './Library'
import { intro, fxLabels } from '../render/effects'
export function Demo() {
  const u = useStudio(),
    fx: string = u.meta
  const apply = () => {
    if (u.page !== 'editor') u.open(u.current)
    u.show()
    if (u.first) u.prop(intro.includes(fx) ? 'enter' : 'fx', fx)
    else
      u.add(
        intro.includes(fx)
          ? 'transition'
          : ['type', 'letters', 'kinetic'].includes(fx)
            ? 'text'
            : fx === 'bars'
              ? 'shape'
              : 'effect',
        undefined,
        undefined,
        undefined,
        { fx },
      )
  }
  return (
    <Dialog
      title={tr(fxLabels[fx])}
      actions={
        <>
          <Btn onClick={() => u.show()}>{tr('閉じる')}</Btn>
          {u.doc && (
            <Btn icon={Plus} onClick={apply}>
              {tr('編集に使用')}
            </Btn>
          )}
        </>
      }
    >
      <div className="samplePlayer">
        <MotionDemo fx={fx} large />
      </div>
    </Dialog>
  )
}
export function Generate() {
  const u = useStudio(),
    mode = u.modal,
    isImage = mode === 'image',
    speech = mode === 'speech'
  const [text, set] = useState('')
  const [platform, provider] = useState(speech && u.data.tools.voicevox ? 'voicevox' : 'mac'),
    [styles, setStyles] = useState<any[]>([]),
    [style, setStyle] = useState(3),
    [speedScale, setSpeed] = useState(1.15)
  const [voice, speaker] = useState('Kyoko'),
    [voices, list] = useState<Record<string, string>>({ Kyoko: 'Kyoko' }),
    [rate, speed] = useState(175)
  const [running, wait] = useState(false),
    [error, fail] = useState(''),
    [result, show] = useState<Asset>(),
    [pick, project] = useState(u.view.project || ''),
    [ref, reference] = useState('')
  const d = u.projects.find(v => v.id === pick),
    [model, select] = useState(d?.model || u.prefs.model),
    [effort, think] = useState(d?.effort || u.prefs.effort)
  const [session, newSession] = useState(id()),
    task = u.tasks.find(t => t.session === session)
  useEffect(() => {
    if (speech)
      void call('voices').then(voices => {
        list(voices)
        speaker(Object.keys(voices).find(k => k.includes('Kyoko')) || Object.keys(voices)[0])
      })
    if (isImage && !u.connection) void u.connect()
  }, [])
  useEffect(() => {
    if (speech && platform === 'voicevox' && !styles.length) {
      wait(true)
      call('voicevox')
        .then(v => {
          setStyles(v)
          setStyle(v.find((s: any) => s.name === 'ノーマル' && s.speaker === 'ずんだもん')?.id ?? v[0]?.id)
        })
        .catch(e => fail(String(e)))
        .finally(() => wait(false))
    }
  }, [platform])
  const create = async () => {
    if (!text.trim() || running) return
    fail('')
    wait(true)
    show(undefined)
    try {
      if (speech)
        show(
          platform === 'voicevox'
            ? await call('synthesize', { text, style, speed: speedScale })
            : await call('speech', { text, voice, rate }),
        )
      else if (isImage) {
        if (!d) throw Error(tr('保存先プロジェクトを選択してください'))
        const sid = id()
        newSession(sid)
        await u.save(d.id)
        const res = await call('ai', {
          project: d.id,
          session: sid,
          mode: 'image',
          prompt: text,
          scope: { type: 'all' },
          model,
          effort,
          access: 'workspace',
          fileIds: ref ? [ref] : [],
        })
        const a = res.produced?.find((a: Asset) => a.kind === 'image')
        if (!a) throw Error(tr('生成画像はありません'))
        show(a)
        u.notice(tr('画像をライブラリに保存しました'))
      }
    } catch (e) {
      fail(String(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog
      title={speech ? tr('ナレーション') : tr('AI画像生成')}
      actions={
        <>
          {result && u.page === 'editor' && (
            <Btn
              icon={Plus}
              onClick={() => {
                u.show()
                void u.addAsset(result)
              }}
            >
              {tr('タイムラインに追加')}
            </Btn>
          )}
          <span className="spacer" />
          {running && !speech ? (
            <Btn icon={Square} onClick={() => call('aiControl', { action: 'cancel', key: task?.id })}>
              {tr('停止')}
            </Btn>
          ) : (
            <Btn
              disabled={
                running ||
                !text.trim() ||
                (speech && platform === 'voicevox' && !styles.length) ||
                (isImage && (!d || !u.connection?.ok))
              }
              icon={running ? LoaderCircle : speech ? Mic : Sparkles}
              className="primary"
              onClick={create}
            >
              {result ? tr('もう一度生成') : tr('生成して保存')}
            </Btn>
          )}
        </>
      }
    >
      <div className="form">
        {isImage ? (
          <>
            <Field name={tr('保存先')}>
              <Select
                label={tr('画像の保存先')}
                value={pick}
                options={{
                  '': tr('プロジェクトを選択'),
                  ...Object.fromEntries(
                    u.projects.filter(p => p.status === 'active').map(p => [p.id, p.name]),
                  ),
                }}
                onChange={k => {
                  project(k)
                  reference('')
                  show(undefined)
                  newSession(id())
                }}
              />
            </Field>
            {!d && !u.projects.length && (
              <Btn icon={Plus} onClick={() => u.show('new')}>
                {tr('新規プロジェクト')}
              </Btn>
            )}
            <Field name={tr('参考画像')}>
              <Select
                value={ref}
                options={{
                  '': tr('なし'),
                  ...Object.fromEntries(
                    (d ? u.picker(d) : []).filter(a => a.kind === 'image').map(a => [a.id, a.name]),
                  ),
                }}
                onChange={reference}
              />
            </Field>
            <ModelsSelect
              model={model}
              effort={effort}
              change={(m, l) => {
                select(m)
                think(l)
              }}
            />
            {u.connectionError && <p className="warn">{u.connectionError}</p>}
          </>
        ) : (
          <>
            <Field name={tr('読み上げ')}>
              <Select
                label={tr('読み上げ')}
                value={platform}
                options={u.data.tools.voicevox ? { voicevox: 'VOICEVOX', mac: 'macOS' } : { mac: 'macOS' }}
                onChange={provider}
              />
            </Field>
            {platform === 'voicevox' ? (
              <>
                <Field name={tr('話者')}>
                  <Select
                    label={tr('話者')}
                    value={String(style)}
                    options={Object.fromEntries(styles.map(s => [s.id, s.speaker + ' ／ ' + s.name]))}
                    onChange={v => setStyle(+v)}
                  />
                </Field>
                <Field name={tr('話速')}>
                  <NumberBox
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={speedScale}
                    onChange={setSpeed}
                    unit={tr('倍')}
                  />
                </Field>
                {styles.length > 0 && (
                  <small>
                    {tr('クレジット　VOICEVOX:')}
                    {styles.find(v => v.id === style)?.speaker}
                  </small>
                )}
              </>
            ) : (
              <>
                <Field name={tr('音声')}>
                  <Select label={tr('音声')} options={voices} value={voice} onChange={speaker} />
                </Field>
                <Field name={tr('速さ')}>
                  <NumberBox min={70} max={450} value={rate} onChange={speed} unit="wpm" />
                </Field>
              </>
            )}
          </>
        )}
        <textarea
          autoFocus
          value={text}
          rows={4}
          maxLength={8000}
          onChange={e => set(e.target.value)}
          placeholder={speech ? tr('読み上げる文章') : tr('被写体や構図、比率を指定…')}
        />
        {running && (
          <div className="row">
            <LoaderCircle size={16} className="spin" />
            {speech
              ? platform === 'voicevox' && !styles.length
                ? tr('音声を確認中')
                : tr('読み上げ中')
              : task?.message || tr('生成中')}
          </div>
        )}
        {result &&
          (isImage ? (
            <img className="generated" alt={tr('生成画像')} src={media(result.id)} />
          ) : (
            <div className="audioDetail">
              <Wave data={result.wave || []} />
              <audio controls src={media(result.id)} />
            </div>
          ))}
        {error && <p className="warn">{error}</p>}
      </div>
    </Dialog>
  )
}
export function Captions() {
  const u = useStudio(),
    items = u.picker().filter(a => a.audio || a.kind === 'srt')
  const c =
    u.first?.asset && u.assets[u.first.asset]?.audio
      ? u.first
      : u.seq.clips.find(c => u.assets[c.asset || '']?.audio)
  const [key, pick] = useState(items.find(a => a.id === c?.asset)?.id || items[0]?.id || ''),
    [text, set] = useState(''),
    [running, wait] = useState(false),
    [error, fail] = useState(''),
    [align, alignTo] = useState(true)
  const [lang, language] = useState('ja'),
    [hint, prompt] = useState(''),
    [voices, list] = useState<Record<string, SpeechText>>({}),
    [mode, change] = useState('plain')
  const a = u.assets[key],
    selected = c?.asset === key ? c : u.seq.clips.find(x => x.asset === key)
  const audibleClips = u.seq.clips.filter(x => x.asset && u.assets[x.asset]?.audio && audible(u.seq, x))
  const ids = Array.from(new Set([...audibleClips.map(x => x.asset!), ...(a?.audio ? [key] : [])]))
  useEffect(() => {
    let live = true
    void call('voiceTexts', ids)
      .then(x => {
        if (live) list(x)
      })
      .catch(e => {
        if (live) fail(String(e))
      })
    return () => {
      live = false
    }
  }, [ids.join('/')])
  const withVoice = audibleClips.filter(x => voices[x.asset!])
  const write = (value: string, kind = 'plain') => {
    fail('')
    change(kind)
    set(value)
  }
  const choose = (v: string) => {
    pick(v)
    write('')
    alignTo(true)
  }
  const load = async (k = key) => {
    wait(true)
    write('')
    try {
      const srt = await (u.assets[k].kind === 'srt' ? call('srt', k) : call('asr', { id: k, lang, hint }))
      if (!srt.trim()) throw Error(tr('発話を検出できませんでした'))
      set(srt)
    } catch (e) {
      fail(String(e))
    } finally {
      wait(false)
    }
  }
  const useAll = () => {
    try {
      const value = timelineNarration(u.seq, voices, withVoice)
      if (!value) throw Error(tr('配置できる原稿がありません'))
      write(value, 'timeline')
    } catch (e) {
      fail(String(e))
    }
  }
  const source = mode !== 'timeline' && align ? selected : undefined
  return (
    <Dialog
      title={tr('字幕')}
      actions={
        <>
          <Btn
            disabled={running}
            icon={FileUp}
            onClick={async () => {
              const file = (await u.import())?.find(a => a.audio || a.kind === 'srt')
              if (file) {
                choose(file.id)
                if (file.kind === 'srt') await load(file.id)
              }
            }}
          >
            {tr('ファイルを選択')}
          </Btn>
          <span className="spacer" />
          <Btn
            disabled={running || !text.trim()}
            className="primary"
            onClick={() => {
              try {
                u.addCaptions(
                  text,
                  mode === 'timeline' ? 0 : source ? source.start : u.head,
                  undefined,
                  source,
                )
                u.show()
              } catch (e) {
                fail(String(e))
              }
            }}
          >
            {tr('字幕レイヤーに追加')}
          </Btn>
        </>
      }
    >
      <div className="form">
        {!!items.length && (
          <Field name={tr('素材')}>
            <Select
              label={tr('字幕の素材')}
              value={key}
              options={Object.fromEntries(items.map(v => [v.id, v.name]))}
              onChange={v => {
                if (!running) choose(v)
              }}
            />
          </Field>
        )}
        {a?.audio && (
          <details>
            <summary>{tr('音声認識の設定')}</summary>
            <Field name={tr('言語')}>
              <Select
                label={tr('認識言語')}
                value={lang}
                options={{
                  auto: tr('自動'),
                  ja: tr('日本語'),
                  en: 'English',
                  zh: tr('中文'),
                  ko: '한국어',
                  fr: 'Français',
                  de: 'Deutsch',
                  es: 'Español',
                }}
                onChange={language}
              />
            </Field>
            <Field name={tr('固有名詞')}>
              <input
                aria-label={tr('認識のヒント')}
                maxLength={400}
                placeholder={tr('名前や専門用語を入力')}
                value={hint}
                onChange={e => prompt(e.target.value)}
              />
            </Field>
          </details>
        )}
        <div className="row">
          {running ? (
            <Btn icon={Square} onClick={() => call('asrCancel')}>
              {tr('認識を中止')}
            </Btn>
          ) : (
            <>
              {a && (
                <Btn onClick={() => load()}>
                  {a.kind === 'srt' ? tr('字幕を読み込む') : tr('このMacで音声を認識')}
                </Btn>
              )}
              {voices[key] && (
                <Btn
                  onClick={() =>
                    write(encodeCues(narrationCues(voices[key], u.seq.h > u.seq.w)), 'original')
                  }
                >
                  {tr('原稿を使う')}
                </Btn>
              )}
              {withVoice.length > 0 && (
                <Btn active={mode === 'timeline'} onClick={useAll}>
                  {tr('原稿をまとめて配置（')}
                  {withVoice.length}）
                </Btn>
              )}
            </>
          )}
        </div>
        {selected && mode !== 'timeline' && (
          <Field name={tr('素材に同期')}>
            <Toggle label={tr('素材に同期')} value={align} onChange={alignTo} />
          </Field>
        )}
        {mode !== 'plain' && (
          <div className="note">
            {mode === 'timeline' ? tr('タイムライン上の読み上げに同期。') : ''}
            {tr('長い原稿の区切り時刻は文字数から推定します。')}
          </div>
        )}
        <textarea
          aria-label={tr('字幕の内容')}
          rows={9}
          disabled={running}
          value={text}
          onChange={e => set(e.target.value)}
          placeholder={tr('SRT または WebVTT をペースト')}
        />
        {error && <p className="warn">{error}</p>}
      </div>
    </Dialog>
  )
}
type Result = Rights & {
  name: string
  direct: string
  bytes?: number
  thumbnail?: string
  mime?: string
  width?: number
  height?: number
}
function Candidate({ item }: { item: Result }) {
  const [preview, set] = useState('')
  useEffect(() => {
    let visible = true
    if (!item.thumbnail) return
    const timer = setTimeout(() => {
      call<string>('mediaPreview', item.thumbnail)
        .then(src => {
          if (visible) set(src)
        })
        .catch(() => {
          if (visible) set('failed')
        })
    }, 180)
    return () => {
      clearTimeout(timer)
      visible = false
    }
  }, [item.thumbnail])
  return (
    <div className="candidate">
      {item.thumbnail &&
        (preview === 'failed' ? (
          <span className="note">{tr('縮小画像がありません')}</span>
        ) : preview ? (
          <img alt={item.name} src={preview} onError={() => set('failed')} />
        ) : (
          <LoaderCircle className="spin" size={18} />
        ))}
      <div className="row">
        <small>
          {[
            item.mime,
            item.width && item.height ? item.width + ' × ' + item.height : '',
            item.bytes ? size(item.bytes) : '',
          ]
            .filter(Boolean)
            .join('　')}
        </small>
        <span className="spacer" />
        {item.url && (
          <Btn small icon={ExternalLink} onClick={() => call('web', item.url).catch(st.fail)}>
            {tr('配布ページを確認')}
          </Btn>
        )}
      </div>
    </div>
  )
}
export function Web() {
  const u = useStudio(),
    [direct, toggle] = useState(false),
    [q, set] = useState(''),
    [items, list] = useState<Result[]>([]),
    [searched, done] = useState(false),
    [running, wait] = useState(false),
    [error, fail] = useState(''),
    [provider, source] = useState<string>(u.meta?.type === 'extension' ? u.meta.id : ''),
    [item, pick] = useState<Result>(),
    [type, filter] = useState('')
  const revision = useRef(0)
  const webError = (e: unknown) =>
    String(e).replace(/^Error: Error invoking remote method 'studio': Error: /, '')
  useEffect(
    () => () => {
      revision.current++
    },
    [],
  )
  const clear = () => {
    revision.current++
    fail('')
    done(false)
    list([])
    pick(undefined)
    wait(false)
  }
  const search = async () => {
    if (!q.trim() || running) return
    clear()
    const key = revision.current
    wait(true)
    try {
      const data = await call('search', { q, provider, type })
      if (revision.current === key) {
        list(data)
        done(true)
      }
    } catch (e) {
      if (revision.current === key) fail(webError(e))
    } finally {
      if (revision.current === key) wait(false)
    }
  }
  const save = async () => {
    if (!item || running) return
    const key = revision.current
    wait(true)
    fail('')
    try {
      const a = await call('fetch', item)
      if (key === revision.current) u.show('asset', a.id)
    } catch (e) {
      if (key === revision.current) fail(String(e))
      else u.fail(e)
    } finally {
      if (key === revision.current) wait(false)
    }
  }
  return (
    <Dialog
      title={tr('外部素材')}
      size="large"
      actions={
        <>
          <span className="note">{tr('利用条件は配布元で確認してください。')}</span>
          <span className="spacer" />
          {running && (
            <>
              <LoaderCircle className="spin" size={14} /> {tr('通信中')}
            </>
          )}
          {item && (
            <Btn disabled={running || !item.direct} className="primary" icon={Download} onClick={save}>
              {tr('読み込む')}
            </Btn>
          )}
        </>
      }
    >
      <div className="row">
        <div className="segment">
          <Btn
            active={!direct}
            disabled={running && !!item}
            onClick={() => {
              if (direct) {
                clear()
                toggle(false)
              }
            }}
          >
            {tr('検索')}
          </Btn>
          <Btn
            active={direct}
            disabled={running && !!item}
            onClick={() => {
              if (!direct) {
                clear()
                toggle(true)
                pick({ name: '', direct: '' })
              }
            }}
          >
            {tr('URLから取得')}
          </Btn>
        </div>
        <span className="spacer" />
        {!direct && (
          <Select
            label={tr('素材プロバイダー')}
            value={provider}
            options={{
              '': 'Wikimedia Commons',
              ...Object.fromEntries(
                u.library.entries
                  .filter(
                    e => e.type === 'extension' && !e.trash && (!e.data.kind || e.data.kind === 'search'),
                  )
                  .map(e => [e.id, e.name]),
              ),
            }}
            onChange={v => {
              clear()
              source(v)
            }}
          />
        )}
      </div>
      {!direct && (
        <div
          className="row externalSearch"
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void search()
          }}
        >
          <Query
            q={q}
            set={v => {
              clear()
              set(v)
            }}
            placeholder={tr('素材を検索')}
          />
          {!provider && (
            <Select
              value={type}
              label={tr('素材の種類')}
              onChange={v => {
                clear()
                filter(v)
              }}
              options={{
                '': tr('すべて'),
                bitmap: tr('写真・画像'),
                drawing: tr('イラスト'),
                video: tr('動画'),
                audio: tr('音声'),
                '3d': tr('3Dモデル'),
              }}
            />
          )}
          <Btn icon={Search} onClick={search} disabled={running || !q.trim()}>
            {tr('検索')}
          </Btn>
        </div>
      )}
      <div className={cx('external', !direct && 'two')}>
        {!direct && (
          <div className="scroll">
            {items.map((v, i) => (
              <Btn
                key={v.direct + i}
                className="result"
                disabled={running}
                active={item?.direct === v.direct}
                onClick={() => {
                  fail('')
                  pick(v)
                }}
              >
                <b>{v.name}</b>
                <small>
                  {v.license}　{v.bytes && size(v.bytes)}
                </small>
              </Btn>
            ))}
            {searched && !running && !items.length && (
              <Empty icon={Search} title={tr('一致する素材がありません')} />
            )}
          </div>
        )}
        {item && (
          <div className="form scroll">
            {!direct && <Candidate key={item.direct} item={item} />}
            {(
              ['direct', 'name', 'url', 'author', 'license', 'conditions', 'commercial', 'credit'] as const
            ).map((k, i) => (
              <Field
                key={k}
                name={
                  [
                    tr('直接URL'),
                    tr('名前'),
                    tr('配布ページ'),
                    tr('作者'),
                    tr('ライセンス'),
                    tr('条件'),
                    tr('商用利用'),
                    tr('クレジット'),
                  ][i]
                }
              >
                <input
                  readOnly={running || (!direct && i === 0)}
                  placeholder={i < 3 ? '' : tr('不明')}
                  value={item[k] || ''}
                  onChange={e => pick({ ...item, [k]: e.target.value })}
                />
              </Field>
            ))}
            {direct && item.url && (
              <Btn icon={ExternalLink} onClick={() => call('web', item.url).catch(u.fail)}>
                {tr('配布ページを確認')}
              </Btn>
            )}
          </div>
        )}
      </div>
      {error && <p className="warn">{error}</p>}
    </Dialog>
  )
}
