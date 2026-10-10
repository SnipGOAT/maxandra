const BASE = 'http://localhost:3000'
async function api(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, data: await res.json().catch(() => null) }
}

async function main() {
  const U = Date.now().toString(36)
  const N = 30
  const M = 10
  const t0 = Date.now()
  const users = []
  for (let i = 0; i < N; i++) {
    const u = U + 'u' + i
    await api('POST', '/api/auth/register', { login: u, email: u + '@x.com', password: 'password123', nickname: 'User ' + i })
    const l = await api('POST', '/api/auth/login', { login: u, password: 'password123' })
    if (l.status !== 200) throw new Error('login fail ' + u)
    users.push({ login: u, token: l.data.accessToken, id: l.data.user.id })
  }
  const t1 = Date.now()
  console.log(`register+login ${N}: ${t1 - t0}ms`)

  const chatIds = []
  for (let i = 1; i < N; i++) {
    const c = await api('POST', '/api/chats/private', { login: users[i].login }, users[0].token)
    chatIds.push(c.data.id)
  }
  const t2 = Date.now()
  console.log(`create ${chatIds.length} private chats: ${t2 - t1}ms`)

  const sends = []
  for (let i = 1; i < N; i++) {
    for (let m = 0; m < M; m++) {
      sends.push(api('POST', `/api/chats/${chatIds[i - 1]}/messages`, { text: `msg-${i}-${m}-${'x'.repeat(50)}` }, users[i].token))
    }
  }
  const results = await Promise.all(sends)
  const failed = results.filter(r => r.status !== 200 && r.status !== 201).length
  const t3 = Date.now()
  console.log(`send ${sends.length} messages (parallel): ${t3 - t2}ms, failures=${failed}`)

  const reads = []
  for (let i = 0; i < 100; i++) reads.push(api('GET', `/api/chats/${chatIds[i % chatIds.length]}/messages?limit=50`, null, users[0].token))
  const rr = await Promise.all(reads)
  const readFailures = rr.filter(r => r.status !== 200).length
  const first = rr.find(r => r.data?.length)?.data?.length
  const t4 = Date.now()
  console.log(`read 100 histories: ${t4 - t3}ms, failures=${readFailures}, messages in chat(first)=${first}`)

  const chatList = await api('GET', '/api/chats', null, users[0].token)
  console.log(`user0 chats: ${chatList.data.length} (expected ${N - 1 + 1})`)
  const lastTexts = chatList.data.filter(c => c.type === 'private').map(c => c.lastMessageText)
  console.log(`denormalized previews ok: ${lastTexts.filter(t => t?.startsWith('msg-')).length}/${lastTexts.length}`)

  const total = Date.now() - t0
  const ok = failed === 0 && readFailures === 0 && chatList.data.length === N
  console.log(`\nSTRESS ${ok ? 'PASSED' : 'FAILED'} in ${total}ms`)
  process.exit(ok ? 0 : 1)
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
