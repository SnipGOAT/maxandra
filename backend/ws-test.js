/*
 * Проверка WebSocket-слоя: авторизация по токену, доставка сообщений, редактирование,
 * удаление, прочтение (read receipts) и индикатор набора текста.
 */
const { io } = require('/Users/snipgoat/maxandra/frontend/node_modules/socket.io-client')

const BASE = process.env.BASE || 'http://localhost:3001'
const WS_PORT = process.env.WS_PORT || BASE.split(':')[2]

async function api(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data }
}

const results = []
const check = (name, cond, extra = '') => {
  const line = `${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' :: ' + extra}`
  results.push(line)
  console.log(line)
  return cond
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

function connect(token) {
  return io(`http://localhost:${WS_PORT}`, { path: '/ws', transports: ['websocket'], auth: { token }, reconnection: false, timeout: 8000 })
}

async function main() {
  const U = 'w' + Date.now().toString(36)
  const PW = 'password123'
  await api('POST', '/api/auth/register', { login: U + 'a', email: U + 'a@x.com', password: PW })
  await api('POST', '/api/auth/register', { login: U + 'b', email: U + 'b@x.com', password: PW })
  const a = (await api('POST', '/api/auth/login', { login: U + 'a', password: PW })).data.accessToken
  const b = (await api('POST', '/api/auth/login', { login: U + 'b', password: PW })).data.accessToken
  const chatId = (await api('POST', '/api/chats/private', { login: U + 'b' }, a)).data.id

  // 1. соединение без токена закрывается
  const bad = connect('garbage.token')
  const badResult = await new Promise(resolve => {
    const t = setTimeout(() => resolve('still_connected'), 4000)
    bad.on('disconnect', () => { clearTimeout(t); resolve('rejected'); bad.close() })
    bad.on('connect_error', () => { clearTimeout(t); resolve('rejected'); bad.close() })
  })
  check('ws rejects invalid token', badResult === 'rejected', badResult)

  // 2. соединение с токеном
  const sa = connect(a)
  const sb = connect(b)
  const ready = await Promise.all([
    new Promise(r => sa.on('connect', () => r(true))),
    new Promise(r => sb.on('connect', () => r(true))),
  ])
  check('ws connects with valid token', ready[0] === true && ready[1] === true)

  // 3. доставка нового сообщения собеседнику
  const gotNew = new Promise(r => sb.on('message:new', e => r(e)))
  const gotChat = new Promise(r => sb.on('chat:updated', e => r(e)))
  const m = await api('POST', `/api/chats/${chatId}/messages`, { text: 'через websocket' }, a)
  const delivered = await Promise.race([gotNew, sleep(5000).then(() => null)])
  check('ws delivers message:new', !!delivered && delivered.message.id === m.data.id, JSON.stringify(delivered))
  const chatEvent = await Promise.race([gotChat, sleep(3000).then(() => null)])
  check('ws delivers chat:updated', !!chatEvent && chatEvent.chat.lastMessageId === m.data.id)

  // 4. редактирование
  const gotEdit = new Promise(r => sb.on('message:updated', e => r(e)))
  await api('PATCH', `/api/messages/${m.data.id}`, { text: 'отредактировано' }, a)
  const edited = await Promise.race([gotEdit, sleep(3000).then(() => null)])
  check('ws delivers message:updated on edit', !!edited && edited.message.text === 'отредактировано', JSON.stringify(edited))

  // 5. прочтение — читающая сторона рассылает статусы
  const gotRead = new Promise(r => sa.on('message:updated', e => { if (e?.message?.status === 'read') r(e) }))
  await api('POST', `/api/chats/${chatId}/read`, {}, b)
  const readReceipt = await Promise.race([gotRead, sleep(3000).then(() => null)])
  check('ws delivers read receipt', !!readReceipt && readReceipt.message.status === 'read', JSON.stringify(readReceipt))

  // 6. удаление для всех
  const gotDel = new Promise(r => sb.on('message:deleted', e => r(e)))
  await api('DELETE', `/api/messages/${m.data.id}?mode=all`, null, a)
  const deleted = await Promise.race([gotDel, sleep(3000).then(() => null)])
  check('ws delivers message:deleted', !!deleted && deleted.messageId === m.data.id, JSON.stringify(deleted))

  // 7. typing
  const gotTyping = new Promise(r => sb.on('typing:start', e => r(e)))
  sa.emit('chat:join', { chatId })
  sb.emit('chat:join', { chatId })
  await sleep(300)
  sa.emit('typing:start', { chatId })
  const typing = await Promise.race([gotTyping, sleep(3000).then(() => null)])
  check('ws delivers typing:start', !!typing && typing.chatId === chatId, JSON.stringify(typing))

  // 8. presence: онлайн/офлайн и корректная работа при втором соединении того же пользователя
  const cLogin = U + 'c'
  await api('POST', '/api/auth/register', { login: cLogin, email: cLogin + '@x.com', password: PW })
  const cLoginRes = await api('POST', '/api/auth/login', { login: cLogin, password: PW })
  const cToken = cLoginRes.data.accessToken
  const cUserId = cLoginRes.data.user.id

  const gotOff = new Promise(r => sb.on('presence', e => { if (e?.userId === cUserId && e?.online === false) r(e) }))
  const gotOn = new Promise(r => sb.on('presence', e => { if (e?.userId === cUserId && e?.online === true) r(e) }))
  const sc = connect(cToken)
  const presenceOn = await Promise.race([gotOn, sleep(4000).then(() => null)])
  check('ws presence: online event', !!presenceOn, JSON.stringify(presenceOn))
  sc.close()
  const presenceOff = await Promise.race([gotOff, sleep(4000).then(() => null)])
  check('ws presence: offline event', !!presenceOff, JSON.stringify(presenceOff))

  // два соединения одного пользователя: закрытие одного не гасит «онлайн»
  const sc1 = connect(cToken)
  const sc2 = connect(cToken)
  await sleep(600)
  let spuriousOffline = false
  const guard = (e) => { if (e?.userId === cUserId && e?.online === false) spuriousOffline = true }
  sb.on('presence', guard)
  sc1.close()
  await sleep(1500)
  sb.off('presence', guard)
  check('second connection keeps user online', !spuriousOffline, `spurious offline=${spuriousOffline}`)
  sc2.close()

  sa.close(); sb.close()
  const failed = results.filter(r => r.startsWith('FAIL'))
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  console.log(`\nWEBSOCKET ${failed.length ? 'FAILED' : 'PASSED'}`)
  process.exit(failed.length ? 1 : 0)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
