import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loginSession } from '../src/main/signIn'
import type { Client } from '../src/main/codex'

function account(loginId = 'expected', authUrl = 'https://auth.openai.com/authorize') {
  const calls: string[] = []
  let account: null | { type: string } = null
  const client: Pick<Client, 'rpc' | 'notify'> = {
    async rpc(method: string, params: any) {
      calls.push(method)
      if (method === 'account/read') {
        assert.equal(params.refreshToken, false)
        return { account }
      }
      if (method === 'account/login/start') {
        assert.deepEqual(params, { type: 'chatgpt' })
        return { loginId, authUrl }
      }
      if (method === 'account/login/cancel') {
        assert.equal(params.loginId, loginId)
        return {}
      }
      throw Error('Unexpected method')
    },
  }
  const logged = (type = 'chatgpt') => {
    account = { type }
  }
  return { client, calls, logged }
}
test('Setup detects an existing sign-in and leaves other authentication modes unchanged', async () => {
  for (const type of ['chatgpt', 'apiKey']) {
    const { client, calls, logged } = account()
    logged(type)
    const result = loginSession(
      client,
      async () => assert.fail('no browser for existing accounts'),
      new AbortController().signal,
    )
    if (type === 'chatgpt') assert.equal(await result, true)
    else await assert.rejects(result, /変更せず/)
    assert.deepEqual(calls, ['account/read'])
  }
})
test('Only the expected login callback plus a successful account recheck can complete setup', async () => {
  for (const confirmed of [true, false]) {
    const { client, calls, logged } = account()
    const previous = (client.notify = () => {})
    const result = await loginSession(
      client,
      async href => {
        assert.equal(href, 'https://auth.openai.com/authorize')
        client.notify?.('account/login/completed', { loginId: 'other', success: false })
        if (confirmed) logged()
        client.notify?.('account/login/completed', { loginId: 'expected', success: true })
      },
      new AbortController().signal,
    )
    assert.equal(result, confirmed)
    assert.deepEqual(calls, [
      'account/read',
      'account/login/start',
      'account/read',
      ...(confirmed ? [] : ['account/login/cancel']),
    ])
    assert.equal(client.notify, previous)
  }
})
test('Untrusted addresses are never opened. Cancel closes exactly the pending login.', async () => {
  for (const url of [
    'https://auth.openai.com.example.org/',
    'http://auth.openai.com',
    'https://a@auth.openai.com',
    'file:///tmp',
    'not-a-url',
  ]) {
    const { client, calls } = account('expected', url)
    let opened = false
    await assert.rejects(
      loginSession(
        client,
        async () => {
          opened = true
        },
        new AbortController().signal,
      ),
    )
    assert.ok(!opened)
    assert.equal(calls.at(-1), 'account/login/cancel')
  }
  const { client, calls } = account()
  const control = new AbortController()
  const result = await loginSession(client, async () => control.abort(), control.signal)
  assert.equal(result, false)
  assert.deepEqual(calls, ['account/read', 'account/login/start', 'account/login/cancel'])
  assert.equal(client.notify, undefined)
})
