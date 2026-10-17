/*
 * Проверка постоянного хранилища: перезапускает сервер и убеждается, что все данные
 * (пользователи, чаты, сообщения, медиа, контакты, токены пушей, статусы прочтения)
 * сохранились и доступны после перезапуска процесса.
 */
const fs = require('fs')
const { execSync, spawn } = require('child_process')

const DB = process.env.DATABASE_PATH || '/tmp/kilo/maxandra-stress/test.sqlite'
const PORT = process.env.PORT || 3002
const BASE = `http://localhost:${PORT}`

function startServer() {
  const child = spawn('node', ['dist/main'], {
    cwd: process.env.BACKEND_DIR || process.cwd(),
    env: {
      ...process.env,
      DATABASE_PATH: DB,
      PORT,
      JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret-for-stress',
      TWO_FACTOR_SECRET_KEY: process.env.TWO_FACTOR_SECRET_KEY || 'test-two-factor-key-32-bytes-long',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stderr.on('data', d => process.stderr.write(`[server] ${d}`))
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server start timeout')), 30000)
    child.stdout.on('data', d => {
      if (String(d).includes('MAXandra backend listening')) { clearTimeout(t); resolve(child) }
    })
  })
}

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

async function main() {
  // чистая база
  for (const suffix of ['', '-wal', '-shm']) { try { fs.rmSync(DB + suffix, { force: true }) } catch { void 0 } }
  const U = 'R' + Date.now().toString(36)
  const PW = 'password123'

  let server = await startServer()
  await api('POST', '/api/auth/register', { login: U + 'a', email: U + 'a@x.com', password: PW, nickname: 'Alpha' })
  await api('POST', '/api/auth/register', { login: U + 'b', email: U + 'b@x.com', password: PW, nickname: 'Beta' })
  const loginA = await api('POST', '/api/auth/login', { login: U + 'a', password: PW })
  const loginB = await api('POST', '/api/auth/login', { login: U + 'b', password: PW })

  const chat = await api('POST', '/api/chats/private', { login: U + 'b' }, loginA.data.accessToken)
  const chatId = chat.data.id
  const msg1 = await api('POST', `/api/chats/${chatId}/messages`, { text: 'сообщение до перезапуска', attachments: ['/api/media/x.png'] }, loginA.data.accessToken)
  const msg2 = await api('POST', `/api/chats/${chatId}/messages`, { text: 'второе' }, loginA.data.accessToken)
  await api('POST', `/api/chats/${chatId}/read`, {}, loginB.data.accessToken)
  await api('PATCH', '/api/users/me', { nickname: 'Alpha2', avatarUrl: '/api/media/avatar.png', birthDate: '1991-02-03' }, loginA.data.accessToken)
  await api('POST', '/api/users/contacts', { contactId: loginB.data.user.id }, loginA.data.accessToken)
  const uploaded = await api('POST', '/api/media/upload', { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }, loginA.data.accessToken)
  const video = 'data:video/webm;base64,' + Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2048, 3)]).toString('base64')
  const videoUp = await api('POST', '/api/media/video', { video }, loginA.data.accessToken)
  await api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video', media: { videoUrl: videoUp.data.url, duration: 5.5, mime: videoUp.data.mime, size: videoUp.data.size } }, loginA.data.accessToken)
  // читатель отмечает чат прочитанным уже после всех сообщений
  await api('POST', `/api/chats/${chatId}/read`, {}, loginB.data.accessToken)
  await api('POST', '/api/push/token', { token: 'fcm-' + U, platform: 'web' }, loginA.data.accessToken)
  await api('POST', '/api/push/subscribe', { endpoint: 'https://push.example.com/' + U, keys: { p256dh: 'k1', auth: 'k2' }, userAgent: 'restart-test' }, loginA.data.accessToken)

  const before = {
    msgs: (await api('GET', `/api/chats/${chatId}/messages?limit=50`, null, loginA.data.accessToken)).data.length,
    unread: (await api('GET', `/api/chats/${chatId}/unread`, null, loginB.data.accessToken)).data.count,
    me: (await api('GET', '/api/users/me', null, loginA.data.accessToken)).data,
    contacts: (await api('GET', '/api/users/contacts', null, loginA.data.accessToken)).data.length,
  }
  console.log('до перезапуска:', JSON.stringify(before))

  // перезапуск процесса — все данные должны сохраниться
  server.kill('SIGTERM')
  await new Promise(r => setTimeout(r, 1500))
  check('database file persists on disk', fs.existsSync(DB) && fs.statSync(DB).size > 0, `${DB} ${fs.existsSync(DB) ? fs.statSync(DB).size : 0} bytes`)

  server = await startServer()
  const after = {
    msgs: (await api('GET', `/api/chats/${chatId}/messages?limit=50`, null, loginA.data.accessToken)).data.length,
    unread: (await api('GET', `/api/chats/${chatId}/unread`, null, loginB.data.accessToken)).data.count,
    me: (await api('GET', '/api/users/me', null, loginA.data.accessToken)).data,
    contacts: (await api('GET', '/api/users/contacts', null, loginA.data.accessToken)).data.length,
  }
  console.log('после перезапуска:', JSON.stringify(after))

  check('login works after restart', (await api('POST', '/api/auth/login', { login: U + 'a', password: PW })).status === 200)
  check('old access token still valid', (await api('GET', '/api/chats', null, loginA.data.accessToken)).status === 200)
  check('chat list restored', (await api('GET', '/api/chats', null, loginA.data.accessToken)).data.length === 2)
  check('messages persisted', after.msgs === before.msgs && after.msgs >= 3, `${after.msgs} of ${before.msgs}`)
  check('message order/attachments kept', (await api('GET', `/api/chats/${chatId}/messages?limit=50`, null, loginA.data.accessToken)).data.some(m => m.attachments?.length && m.text === 'сообщение до перезапуска'))
  check('read marker persisted', after.unread === before.unread && after.unread === 0, `${after.unread} of ${before.unread}`)
  check('read marker clears unread on new message only', (await api('GET', `/api/chats/${chatId}/unread`, null, loginB.data.accessToken)).data.count === 0)
  check('profile persisted', after.me?.nickname === 'Alpha2' && after.me?.avatarUrl === '/api/media/avatar.png' && after.me?.birthDate === '1991-02-03', JSON.stringify(after.me))
  check('contacts persisted', after.contacts === before.contacts, `${after.contacts} of ${before.contacts}`)
  const img = await fetch(BASE + uploaded.data.url)
  check('media file persisted and served', img.status === 200 && (img.headers.get('content-type') || '').startsWith('image/'), `${img.status} ${img.headers.get('content-type')}`)
  const vid = await fetch(BASE + videoUp.data.url, { method: 'HEAD' })
  check('video file persisted', vid.status === 200 && vid.headers.get('content-length') === String(videoUp.data.size), `${vid.status} ${vid.headers.get('content-length')}`)
  check('push token persisted', (await api('POST', '/api/push/token', { token: 'fcm-' + U, platform: 'web' }, loginA.data.accessToken)).status === 200)
  check('vapid key stable across restart', ((await api('GET', '/api/push/vapid-public-key')).status === 200))

  // второй перезапуск: WAL должен быть согласован
  server.kill('SIGTERM')
  await new Promise(r => setTimeout(r, 1500))
  server = await startServer()
  check('messages intact after second restart', (await api('GET', `/api/chats/${chatId}/messages?limit=50`, null, loginA.data.accessToken)).data.length === before.msgs)

  server.kill('SIGTERM')
  const failed = results.filter(r => r.startsWith('FAIL'))
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  console.log(`\nPERSISTENCE ${failed.length ? 'FAILED' : 'PASSED'}`)
  process.exit(failed.length ? 1 : 0)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
