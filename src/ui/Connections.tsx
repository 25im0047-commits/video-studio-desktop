import { useState, useEffect } from 'react'
import { ArrowUpRight, Music2, Box, RefreshCw } from 'lucide-react'
import { Btn } from './common'
import { call, useStudio } from './state'
import { getLanguage } from '../shared/locale'
import type { AppName, setupState } from '../main/connections'

const link = (url: string) => call('web', url)
export function Connections({ results }: { results?: Record<string, string> } = {}) {
  const u = useStudio()
  const label = (ja: string, en: string) => (getLanguage() === 'ja' ? ja : en)
  const [env, set] = useState<ReturnType<typeof setupState>>()
  const [busy, wait] = useState('')
  const [state, update] = useState<Record<string, string>>({})
  const [message, say] = useState('')
  useEffect(() => {
    if (results) update(results)
  }, [results])
  const refresh = () => call('setupState').then(set).catch(u.fail)
  useEffect(() => {
    void refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  const check = async (name: AppName, action = 'probe') => {
    if (busy) return
    wait(name)
    say('')
    try {
      await refresh()
      if (action === 'launch') {
        const problem = await call('launchBlender')
        if (problem) throw Error(problem)
        say(
          label(
            'Blenderで接続を開始し、「接続テスト」を押してください。',
            'Start the server in Blender, then test again.',
          ),
        )
        return
      }
      if (action !== 'probe') {
        if (!(await call('setupLocal', { name, action }))) return
        say(
          action === 'register'
            ? label('登録しました。ツールの応答を確認しています。', 'Registered. Checking tools…')
            : name === 'blender'
              ? label(
                  '作業を保存し、Blenderを再起動して接続してください。',
                  'Save your work and restart Blender.',
                )
              : label('音声の準備が終わりました。', 'Audio setup completed.'),
        )
        await u.connect(true)
      }
      const result = await call('probeLocal', name)
      update(old => ({ ...old, [name]: result }))
      if (action === 'register') say('')
    } catch (e) {
      update(old => ({ ...old, [name]: 'error' }))
      say(
        String(e)
          .replace(/^.*Error: /, '')
          .slice(0, 240),
      )
    } finally {
      wait('')
    }
  }
  const rows = u.connection?.mcp
  return (
    <section className="setupTools">
      <div className="between">
        <h3>{label('制作ツールをつなぐ', 'Connect creative tools')}</h3>
        <Btn
          small
          icon={RefreshCw}
          disabled={!!busy || u.connecting}
          onClick={() => {
            update({})
            say('')
            void refresh()
            void u.connect(true)
          }}
        >
          {label('再確認', 'Refresh')}
        </Btn>
      </div>
      <small>
        {label(
          '写真広告はどちらも不要です。使いたい機能だけ追加できます。',
          'Photo ads work without either tool. Add only what you need.',
        )}
      </small>
      {env && !env.ffmpeg && (
        <p className="warn">
          {label(
            '動画の読み込み・書き出しには FFmpeg と ffprobe が必要です。',
            'Media requires FFmpeg and ffprobe.',
          )}{' '}
          <Btn small icon={ArrowUpRight} onClick={() => link('https://ffmpeg.org/download.html#build-mac')}>
            FFmpeg
          </Btn>
        </p>
      )}
      {env && !env.codex && (
        <p>
          {label(
            '接続にはCodexが必要です。ChatGPTをインストールし、設定で接続を確認してください。',
            'Install ChatGPT, then check your Codex connection.',
          )}{' '}
          <Btn small icon={ArrowUpRight} onClick={() => link('https://chatgpt.com/download/')}>
            ChatGPT
          </Btn>
        </p>
      )}
      {(['audio-studio', 'blender'] as const).map(name => {
        const audio = name === 'audio-studio',
          row = rows?.find(r => r.name === name)
        const result = state[name],
          available = row?.tools.includes(audio ? 'generate_audio' : 'get_addon_status')
        const missing = result === 'missing' || (!row && !!rows && !result)
        const title = audio ? 'Audio Studio' : 'Blender'
        const ready = result === 'ready' || (audio && result === 'listed')
        const status =
          busy === name
            ? label('処理中…', 'Working…')
            : result === 'outdated'
              ? label('接続済み · 更新あり', 'Connected · Update available')
              : result === 'ready'
                ? label('アプリ応答あり', 'App connected')
                : result === 'listed'
                  ? label('ツール応答あり', 'Tools available')
                  : result === 'offline' || result === 'error'
                    ? label('応答を確認できません', 'Not responding')
                    : missing
                      ? label('未登録', 'Not registered')
                      : available
                        ? label('ツール検出', 'Tools detected')
                        : row
                          ? label('登録済み', 'Registered')
                          : label('未確認', 'Unchecked')
        const needApp = !audio && env && !env.blender
        const canSetup = env?.uv && env.codex && !needApp
        return (
          <details key={name} className="setupRow">
            <summary>
              <span>
                {audio ? <Music2 size={18} /> : <Box size={18} />}
                <b>{title}</b>
                <small>
                  {audio ? label('BGM・効果音', 'Music and effects') : label('3D制作', '3D production')}
                </small>
                <span className="spacer" />
                <small className={ready ? 'ok' : ''}>{status}</small>
              </span>
            </summary>
            <div className="setupSteps">
              {needApp ? (
                <p>
                  {label(
                    'Blenderをアプリケーションに入れ、初回起動を済ませてください。',
                    'Install Blender in Applications and start it once.',
                  )}{' '}
                  <Btn icon={ArrowUpRight} small onClick={() => link('https://www.blender.org/download/')}>
                    {label('Blenderを入手', 'Get Blender')}
                  </Btn>
                </p>
              ) : null}
              {env && !env.uv && (!row || !ready) && (
                <p>
                  {label(
                    '追加や更新には uv が必要です。導入後に再確認してください。',
                    'Install uv for setup or updates, then refresh.',
                  )}{' '}
                  <Btn
                    small
                    icon={ArrowUpRight}
                    onClick={() => link('https://docs.astral.sh/uv/getting-started/installation/')}
                  >
                    {label('uv の導入', 'Get uv')}
                  </Btn>
                </p>
              )}
              <p>
                {audio
                  ? label(
                      '初回は音声モデルを準備し、接続先を登録します。テストでは音を生成せず、生成ツールの応答を確認します。',
                      'Prepare the audio model, then register the connection. The test lists tools without generating audio.',
                    )
                  : label(
                      '本体とAI接続は別です。アドオンを準備し、Blenderで N キー → MCP for Blender → Connect を押してからテストします。',
                      'The app and the connection are separate. Set up the add-on. In Blender press N → MCP for Blender → Connect, then test.',
                    )}
              </p>
              <div className="wrap">
                {canSetup && (
                  <Btn small disabled={!!busy} onClick={() => check(name, 'prepare')}>
                    {audio
                      ? label('音声モデルを準備', 'Prepare model')
                      : result === 'outdated'
                        ? label('アドオンを更新', 'Update add-on')
                        : label('アドオンを準備', 'Prepare add-on')}
                  </Btn>
                )}
                {!audio && env?.blender && (
                  <Btn small disabled={!!busy} onClick={() => check(name, 'launch')}>
                    {label('Blenderを開く', 'Open Blender')}
                  </Btn>
                )}
                {!row && canSetup && (
                  <Btn small disabled={!!busy || u.connecting} onClick={() => check(name, 'register')}>
                    {label('接続先を登録', 'Register')}
                  </Btn>
                )}
                <Btn small className="primary" disabled={!!busy || !env?.codex} onClick={() => check(name)}>
                  {label('接続テスト', 'Test connection')}
                </Btn>
                <Btn
                  small
                  icon={ArrowUpRight}
                  onClick={() =>
                    link(
                      audio
                        ? 'https://github.com/kanaworksai-hue/audio-studio-mcp/blob/main/README.ja.md'
                        : 'https://github.com/ahujasid/mcp-for-blender',
                    )
                  }
                >
                  {label('導入手順', 'Setup guide')}
                </Btn>
              </div>
              {result === 'outdated' && (
                <p>
                  {label(
                    'アドオンに更新があります。更新後はBlenderを再起動してください。',
                    'An add-on update is available. Restart Blender after updating.',
                  )}
                </p>
              )}
            </div>
          </details>
        )
      })}
      {message && <p role="status">{message}</p>}
    </section>
  )
}
