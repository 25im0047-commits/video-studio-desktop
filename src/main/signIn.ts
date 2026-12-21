import { withClient, type Client } from './codex'
import type { Prefs } from '../shared/model'

// Browser and Codex own all credentials. Never send the authorization URL, cookies,
// callback payload or tokens to the video editor, log files or the project.
export async function loginSession(
  c: Pick<Client, 'rpc' | 'notify'>,
  open: (url: string) => Promise<void>,
  signal: AbortSignal,
) {
  const check = async () => {
    signal.throwIfAborted()
    const account = (await c.rpc('account/read', { refreshToken: false })).account
    signal.throwIfAborted()
    if (account && account.type !== 'chatgpt')
      throw Error(
        '別のログイン設定があるため、変更せずに停止しました。ChatGPTアプリから接続を確認してください。',
      )
    return !!account
  }
  if (await check()) return true
  const previous = c.notify
  let loginId = '',
    resolve!: (v: boolean) => void
  const done = new Promise<boolean>(res => {
    resolve = res
  })
  const stop = () => resolve(false)
  const timer = setTimeout(stop, 180000)
  signal.addEventListener('abort', stop, { once: true })
  let success = false
  try {
    c.notify = (method, p) => {
      if (method === 'account/login/completed' && loginId && p.loginId === loginId)
        resolve(p.success === true)
    }
    const r = await c.rpc('account/login/start', { type: 'chatgpt' }, 20000)
    if (typeof r?.loginId !== 'string' || !r.loginId || typeof r.authUrl !== 'string') throw Error()
    loginId = r.loginId
    signal.throwIfAborted()
    const url = new URL(r.authUrl)
    if (
      !['https://auth.openai.com', 'https://auth0.openai.com'].includes(url.origin) ||
      url.username ||
      url.password
    )
      throw Error()
    await open(url.href)
    if (!(await done)) return false
    success = await check()
    return success
  } catch {
    if (signal.aborted) return false
    throw Error('ログインを確認できませんでした。ChatGPTアプリでログインしてから再確認してください。')
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    c.notify = previous
    if (loginId && !success) await c.rpc('account/login/cancel', { loginId }, 3000).catch(() => {})
  }
}
let pending: AbortController | undefined
export async function signIn(prefs: Prefs, cwd: string, open: (url: string) => Promise<void>) {
  if (pending) throw Error('ログインの完了をお待ちください')
  const active = (pending = new AbortController())
  try {
    return await withClient(prefs, cwd, c => loginSession(c, open, active.signal))
  } finally {
    pending = undefined
  }
}
export function cancelSignIn() {
  pending?.abort()
}
