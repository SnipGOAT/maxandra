/*
 * Нагрузочный тест MAXandra: конкурентность, отказоустойчивость и сохранность данных.
 *   node loadtest.js          — обычный прогон
 *   THROTTLE_LIMIT=100000 — запускать сервер с поднятым лимитом, чтобы измерять чистую пропускную способность
 */
const BASE = process.env.BASE || 'http://localhost:3000'
const DB = process.env.DATABASE_PATH || 'data/maxandra.sqlite'

async function api(method, path, body, token, opts = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(opts.timeout || 60000),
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

const U = 'L' + Date.now().toString(36)
const PW = 'password123'
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function register(i) {
  const login = `${U}u${i}`
  const reg = await api('POST', '/api/auth/register', { login, email: `${login}@x.com`, password: PW, nickname: `User ${i}` })
  if (reg.status !== 201 && reg.status !== 200) throw new Error(`register ${reg.status} ${JSON.stringify(reg.data)}`)
  const log = await api('POST', '/api/auth/login', { login, password: PW })
  if (log.status !== 200) throw new Error(`login ${log.status}`)
  return { id: log.data.user.id, login, token: log.data.accessToken }
}

async function main() {
  const N = Number(process.env.N || 25)
  const M = Number(process.env.M || 20)

  // ---------- 1. параллельная регистрация ----------
  let t0 = Date.now()
  const users = await Promise.all(Array.from({ length: N }, (_, i) => register(i)))
  check(`register ${N} users concurrently`, users.length === N, `${Date.now() - t0}ms`)
  console.log(`  регистрация+вход: ${Date.now() - t0}ms`)

  // ---------- 2. дубликаты не ломают сервер ----------
  const dup = await Promise.all(Array.from({ length: 5 }, () =>
    api('POST', '/api/auth/register', { login: users[0].login, email: 'dup@x.com', password: PW })))
  check('concurrent duplicate registrations rejected 409', dup.every(r => r.status === 409), JSON.stringify(dup.map(r => r.status)))

  // ---------- 3. групповая переписка ----------
  const group = await api('POST', '/api/chats/group', { title: 'Stress group', memberIds: users.map(u => u.id) }, users[0].token)
  check('group with all members', group.status === 200 && !!group.data?.id, JSON.stringify(group.data))
  const groupId = group.data.id
  const members = (await api('GET', `/api/chats/${groupId}`, null, users[0].token)).data.members
  check('group membership complete', members.length === N, `${members.length} of ${N}`)

  // ---------- 4. параллельная отправка сообщений ----------
  t0 = Date.now()
  const sends = []
  for (let i = 0; i < N; i++) {
    for (let m = 0; m < M; m++) {
      sends.push(api('POST', `/api/chats/${groupId}/messages`, { text: `m-${i}-${m} ${'x'.repeat(100)}` }, users[i].token))
    }
  }
  const sent = await Promise.all(sends)
  const bad = sent.filter(r => r.status !== 200 && r.status !== 201)
  check(`send ${sends.length} messages concurrently`, bad.length === 0, `failed=${bad.length} first=${String(JSON.stringify(bad.length ? (bad[0].data || bad[0]) : '')).slice(0, 200)}`)
  console.log(`  отправка: ${Date.now() - t0}ms (${Math.round(sends.length / ((Date.now() - t0) / 1000))} msg/s)`)

  // ---------- 5. история и превью ----------
  const hist = await api('GET', `/api/chats/${groupId}/messages?limit=500`, null, users[3].token)
  check('history caps limit at 200', hist.status === 200 && hist.data.length === 200, `${hist.data?.length}`)
  let cursor = hist.data[hist.data.length - 1]
  const seenIds = new Set(hist.data.map(m => m.id))
  let pages = 1
  while (cursor && pages < 20) {
    const page = await api('GET', `/api/chats/${groupId}/messages?limit=200&before=${new Date(cursor.createdAt).getTime()}&beforeSeq=${cursor.seq}`, null, users[3].token)
    if (page.status !== 200 || !page.data.length) break
    page.data.forEach(m => seenIds.add(m.id))
    cursor = page.data[page.data.length - 1]
    pages++
  }
  check('history pagination returns every message exactly once', seenIds.size === N * M, `${seenIds.size} of ${N * M} in ${pages} pages`)
  const list = (await api('GET', '/api/chats', null, users[0].token)).data
  const g = list.find(c => c.id === groupId)
  check('chat preview matches newest message', !!g && g.lastMessageText.startsWith('m-') && g.lastMessageId, JSON.stringify(g).slice(0, 200))

  // ---------- 6. непрочитанные ----------
  const unread = await api('GET', `/api/chats/${groupId}/unread`, null, users[10].token)
  check('unread count correct', unread.status === 200 && unread.data.count === (N - 1) * M, JSON.stringify(unread.data))
  const read = await api('POST', `/api/chats/${groupId}/read`, {}, users[10].token)
  check('mark read', read.status === 200, JSON.stringify(read.data))
  const unread2 = await api('GET', `/api/chats/${groupId}/unread`, null, users[10].token)
  check('unread count cleared', unread2.data.count === 0, JSON.stringify(unread2.data))
  const list2 = (await api('GET', '/api/chats', null, users[10].token)).data
  check('unread counter persisted in chat list', list2.find(c => c.id === groupId)?.unreadCount === 0, JSON.stringify(list2.find(c => c.id === groupId)))

  // ---------- 7. массовое чтение ----------
  t0 = Date.now()
  const reads = []
  for (let i = 0; i < 200; i++) reads.push(api('GET', `/api/chats/${groupId}/messages?limit=50`, null, users[i % N].token))
  const rr = await Promise.all(reads)
  check('200 parallel history reads', rr.every(r => r.status === 200), `failed=${rr.filter(r => r.status !== 200).length}`)
  console.log(`  чтение: ${Date.now() - t0}ms`)

  // ---------- 8. редактирование и удаление под нагрузкой ----------
  const mine = sent.slice(0, 20).filter(r => r.data?.id)
  const edits = await Promise.all(mine.map((r, i) => api('PATCH', `/api/messages/${r.data.id}`, { text: `edited-${i}` }, users[0].token)))
  check('parallel edits', edits.every(r => r.status === 200), JSON.stringify(edits.filter(r => r.status !== 200)[0]?.data || {}))
  const dels = await Promise.all(mine.slice(0, 10).map(r => api('DELETE', `/api/messages/${r.data.id}?mode=all`, null, users[0].token)))
  check('parallel delete-for-all', dels.every(r => r.status === 200), JSON.stringify(dels.filter(r => r.status !== 200)[0]?.data || {}))
  const hist2 = (await api('GET', `/api/chats/${groupId}/messages?limit=200`, null, users[3].token)).data
  const stillThere = hist2.filter(m => mine.slice(0, 10).some(r => r.data?.id === m.id))
  check('deleted messages excluded', hist2.length === 200 && stillThere.length === 0, `${hist2.length} rows, deleted visible=${stillThere.length}`)

  // ---------- 9. большое видео ----------
  const bigVideo = 'data:video/webm;base64,' + Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(12 * 1024 * 1024, 7)]).toString('base64')
  t0 = Date.now()
  const up = await api('POST', '/api/media/video', { video: bigVideo }, users[1].token, { timeout: 120000 })
  check('12 MB video upload', up.status === 200 && up.data.mime === 'video/webm', String(up.status) + ' ' + JSON.stringify(up.data).slice(0, 120))
  console.log(`  загрузка видео: ${Date.now() - t0}ms`)
  const vidMsg = await api('POST', `/api/chats/${groupId}/messages`, {
    text: '', type: 'video',
    media: { videoUrl: up.data.url, duration: 12.3, size: up.data.size, mime: up.data.mime },
  }, users[1].token)
  check('video message after big upload', vidMsg.status === 200 || vidMsg.status === 201, String(vidMsg.status))
  const served = await fetch(BASE + up.data.url, { method: 'HEAD' })
  check('video served via HEAD', served.status === 200 && served.headers.get('content-length') === String(up.data.size), `${served.status} ${served.headers.get('content-length')}/${up.data.size}`)

  // ---------- 10. защита от флуда ----------
  const unlimited = Number(process.env.SKIP_THROTTLE_CHECK || 0) === 1 || Number(process.env.THROTTLE_LIMIT || 600) > 1000
  const flood = []
  for (let i = 0; i < 200; i++) flood.push(api('GET', '/api/chats', null, users[2].token))
  const fr = await Promise.all(flood)
  const throttled = fr.filter(r => r.status === 429).length
  if (unlimited) console.log(`INFO throttler limit raised by env — 429 count=${throttled} (не проверяем)`)
  else check('throttler protects the API (429 appears under flood)', throttled > 0, `429 count=${throttled} of 200`)

  await sleep(1000)
  const afterFlood = await api('GET', '/api/chats', null, users[2].token)
  check('API recovers after flood', afterFlood.status === 200, String(afterFlood.status))

  // ---------- 11. состояние БД ----------
  const fs = require('fs')
  check('database file exists', fs.existsSync(DB), DB)
  const wal = fs.existsSync(DB + '-wal')
  console.log(`  db size: ${(fs.statSync(DB).size / 1024 / 1024).toFixed(2)} MB, wal: ${wal}`)

  const failed = results.filter(r => r.startsWith('FAIL'))
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) console.log(`\nFAILED:\n${failed.join('\n')}`)
  console.log(`\nLOAD ${failed.length ? 'FAILED' : 'PASSED'}`)
  process.exit(failed.length ? 1 : 0)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
