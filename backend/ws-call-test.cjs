const { io } = require('socket.io-client')

const BASE = process.env.BASE || 'http://127.0.0.1:18082'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function api(method, path, body, token) {
  const response = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await response.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: response.status, data }
}
function connect(token) { return io(BASE, { path: '/ws', transports: ['websocket'], auth: { token }, reconnection: false, timeout: 5000 }) }
async function main() {
  const suffix = Date.now().toString(36)
  const password = 'AuditPass123!'
  const aLogin = `wsa${suffix}`, bLogin = `wsb${suffix}`
  for (const [login, email] of [[aLogin, `${aLogin}@test.local`], [bLogin, `${bLogin}@test.local`]]) {
    const r = await api('POST', '/api/auth/register', { login, email, password })
    if (r.status !== 201 && r.status !== 200) throw new Error(`register ${login}: ${r.status}`)
  }
  const a = (await api('POST', '/api/auth/login', { login: aLogin, password })).data
  const b = (await api('POST', '/api/auth/login', { login: bLogin, password })).data
  const chat = (await api('POST', '/api/chats/private', { login: bLogin }, a.accessToken)).data
  const sa = connect(a.accessToken), sb = connect(b.accessToken)
  await Promise.all([new Promise((resolve, reject) => { sa.once('connect', resolve); sa.once('connect_error', reject) }), new Promise((resolve, reject) => { sb.once('connect', resolve); sb.once('connect_error', reject) })])
  const received = new Promise(resolve => sb.once('call:offer', resolve))
  sa.emit('call:offer', { to: b.user.id, chatId: chat.id, offer: { type: 'offer', sdp: 'audit' }, callType: 'audio' })
  const offer = await Promise.race([received, sleep(3000).then(() => null)])
  if (!offer || offer.from !== a.user.id) throw new Error('valid call offer was not delivered')
  const dnd = new Promise(resolve => sa.once('call:busy', resolve))
  await api('PATCH', '/api/users/me/dnd', { dnd: true }, b.accessToken)
  sa.emit('call:offer', { to: b.user.id, chatId: chat.id, offer: { type: 'offer', sdp: 'dnd' }, callType: 'audio' })
  const dndBusy = await Promise.race([dnd, sleep(3000).then(() => null)])
  if (!dndBusy) throw new Error('DND call was not rejected')
  await api('PATCH', '/api/users/me/dnd', { dnd: false }, b.accessToken)

  const blocked = new Promise(resolve => sa.once('call:busy', resolve))
  await api('POST', `/api/users/block/${b.user.id}`, {}, a.accessToken)
  sa.emit('call:offer', { to: b.user.id, chatId: chat.id, offer: { type: 'offer', sdp: 'blocked' }, callType: 'audio' })
  const busy = await Promise.race([blocked, sleep(3000).then(() => null)])
  if (!busy) throw new Error('blocked call was not rejected')
  sa.close(); sb.close()
  console.log('WEBSOCKET CALL TEST PASSED')
}
main().catch(error => { console.error('WEBSOCKET CALL TEST FAILED:', error.message); process.exit(1) })
