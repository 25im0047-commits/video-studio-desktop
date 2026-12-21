import { useEffect, useState, useRef } from 'react'
import { Check, CircleDashed, RefreshCw, LogIn } from 'lucide-react'
import type { setupState } from '../main/connections'
import { call, useStudio } from './state'
import { Btn, Dialog } from './common'
import { Connections } from './Connections'
import { msg } from './Creative'
import { tr } from '../shared/locale'

const ready = () => msg('準備完了', 'Ready')
function Line({ name, status, ok }: { name: string; status: string; ok: boolean }) {
  return (
    <div className={'setupCheck ' + (ok ? 'ok' : '')}>
      {ok ? <Check size={17} /> : <CircleDashed size={16} />}
      <span>{name}</span>
      <small>{status}</small>
    </div>
  )
}
export function Setup() {
  const u = useStudio(),
    [env, setEnv] = useState<ReturnType<typeof setupState>>(),
    [results, set] = useState<Record<string, string>>({})
  const [working, busy] = useState(''),
    [problem, say] = useState('')
  const alive = useRef(true)
  const read = () =>
    call<ReturnType<typeof setupState>>('setupState').then(v => {
      if (alive.current) setEnv(v)
      return v
    })
  useEffect(() => {
    alive.current = true
    const refresh = () => void read().catch(u.fail)
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      alive.current = false
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const check = async () => {
    if (working) return
    busy('check')
    say('')
    set({})
    try {
      const installed = await read()
      if (!installed.codex || !alive.current) return
      await u.connect(true)
      if (!u.connection?.ok || !alive.current) return
      for (const name of ['audio-studio', 'blender']) {
        if (!alive.current) return
        const state = u.connection.mcp?.some(v => v.name === name)
          ? await call<string>('probeLocal', name).catch(() => 'offline')
          : 'missing'
        if (alive.current) set(v => ({ ...v, [name]: state }))
      }
    } catch {
      say(
        msg(
          '接続を確認できませんでした。必要な項目を開いてください。',
          'Could not verify the connection. Open a tool for details.',
        ),
      )
    } finally {
      busy('')
    }
  }
  const login = async () => {
    busy('login')
    say('')
    try {
      const ok = await call('signIn')
      if (ok && alive.current) await u.connect()
      else if (alive.current)
        say(msg('ログインをキャンセルしたか、時間が切れました。', 'Sign-in was cancelled or timed out.'))
    } catch (e) {
      say(String(e).replace(/^Error:\s*/, ''))
    } finally {
      busy('')
    }
  }
  const close = () => {
    if (working === 'login') void call('cancelSignIn').catch(u.fail)
    u.show()
  }
  const ok = !!u.connection?.ok,
    checking = u.connecting || !!working
  const state = (yes: boolean) => (yes ? ready() : msg('要設定', 'Setup needed'))
  return (
    <Dialog
      title={msg('初期設定', 'Setup')}
      size="quickSetup"
      close={close}
      actions={
        <>
          <Btn disabled={checking} onClick={() => u.show('settings')}>
            {msg('詳細設定', 'Advanced settings')}
          </Btn>
          <span className="spacer" />
          <Btn className="primary" onClick={close}>
            {tr('完了')}
          </Btn>
        </>
      }
    >
      <section className="setupBody scroll">
        <div className="between">
          <strong>{msg('このMacで使える機能', 'Available on this Mac')}</strong>
          <Btn icon={RefreshCw} disabled={checking} onClick={() => void check()}>
            {checking ? msg('確認中…', 'Checking…') : msg('まとめて確認', 'Check all')}
          </Btn>
        </div>
        {env && (
          <div className="setupChecks">
            <Line
              name={msg('動画の編集・書き出し', 'Edit and export')}
              ok={env.ffmpeg}
              status={state(env.ffmpeg)}
            />
            <Line
              name={msg('商品写真から広告を作る', 'On-device photo ads')}
              ok={env.ffmpeg}
              status={env.ffmpeg ? msg('ログイン不要', 'No sign-in needed') : state(false)}
            />
            <Line
              name={msg('AIと制作', 'Create with AI')}
              ok={ok}
              status={
                ok
                  ? msg('ChatGPT 接続済み', 'ChatGPT connected')
                  : !env.codex
                    ? msg('アプリが必要', 'App required')
                    : u.connectionError || u.connection
                      ? msg('接続を確認', 'Check login')
                      : msg('未確認', 'Not checked')
              }
            />
            <Line
              name={msg('ナレーション', 'Narration')}
              ok={env.voice}
              status={env.voice ? msg('Macの読み上げ', 'Mac voices') : state(false)}
            />
            <Line
              name={msg('自動字幕', 'Automatic captions')}
              ok={env.captions && env.ffmpeg}
              status={state(env.captions && env.ffmpeg)}
            />
          </div>
        )}
        {!ok && env?.codex && (
          <div className="setupLogin">
            <p>
              {working === 'login'
                ? msg('ブラウザでChatGPTにログインしてください。', 'Complete sign-in in your browser.')
                : msg(
                    'ChatGPTのアカウントで使えます。APIキーは不要です。',
                    'Use a ChatGPT account. No API key required.',
                  )}
            </p>
            {working === 'login' ? (
              <Btn onClick={() => void call('cancelSignIn').catch(u.fail)}>{tr('キャンセル')}</Btn>
            ) : (
              <Btn icon={LogIn} disabled={checking} onClick={() => void login()}>
                {msg('ChatGPTでログイン', 'Sign in with ChatGPT')}
              </Btn>
            )}
          </div>
        )}
        {problem && (
          <p role="alert" className="warn">
            {problem}
          </p>
        )}
        {!ok && (u.connection?.reason || u.connectionError) && (
          <small className="warn">{u.connection?.reason || u.connectionError}</small>
        )}
        <h3>{msg('音楽・3Dの追加機能', 'Optional music and 3D')}</h3>
        <Connections results={results} />
      </section>
    </Dialog>
  )
}
