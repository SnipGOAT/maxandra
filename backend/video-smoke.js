// Проверка серверной части видеосообщений: загрузка видео, отправка/чтение видеосообщения, модерация ссылок.
// Запуск: node backend/video-smoke.js   (бэкенд должен слушать :3000)
async function api(method, path, body, token) {
  const res = await fetch('http://localhost:3000' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, data: await res.json().catch(() => null) }
}

const U = 'v' + Date.now().toString(36)
// Минимальный, но валидный контейнер webm не нужен — сервер не парсит содержимое.
// EBML-заголовок webm, дальше — произвольные байты (сервер не парсит содержимое)
const WEBM_B64 = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('fake-webm-body')]).toString('base64')

async function main() {
  const results = []
  const check = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' :: ' + extra}`)

  const reg = await api('POST', '/api/auth/register', { login: U + 'a', email: U + 'a@i.com', password: 'password123', nickname: 'Ann' })
  check('register', reg.status === 201 || reg.status === 200, JSON.stringify(reg.data))
  const login = await api('POST', '/api/auth/login', { login: U + 'a', password: 'password123' })
  const token = login.data.accessToken
  check('auth', login.status === 200 && !!token)
  const reg2 = await api('POST', '/api/auth/register', { login: U + 'b', email: U + 'b@i.com', password: 'password123', nickname: 'Bob' })
  check('register second user', reg2.status === 201 || reg2.status === 200, JSON.stringify(reg2.data))
  const tokenB = (await api('POST', '/api/auth/login', { login: U + 'b', password: 'password123' })).data.accessToken
  check('auth second user', !!tokenB)

  const chat = await api('POST', '/api/chats/private', { login: U + 'b' }, token)
  const chatId = chat.data.id

  // --- загрузка видео ---
  const up = await api('POST', '/api/media/video', { video: `data:video/webm;base64,${WEBM_B64}` }, token)
  check('video upload', up.status === 200 && up.data.url.startsWith('/api/media/'), JSON.stringify(up.data))
  const served = await fetch('http://localhost:3000' + up.data.url, { method: 'GET', headers: { range: 'bytes=0-3' } })
  check('video served with range', served.status === 200 || served.status === 206, String(served.status))
  check('video content-type', (served.headers.get('content-type') || '').includes('video/webm'), served.headers.get('content-type'))

  const badMime = await api('POST', '/api/media/video', { video: 'data:image/png;base64,AAAA' }, token)
  check('non-video rejected', badMime.status === 400, String(badMime.status))
  const fakeMp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), Buffer.from('isom')]).toString('base64')
  const sniffed = await api('POST', '/api/media/video', { video: 'data:video/webm;codecs="vp8";base64,' + fakeMp4 }, token)
  check('format detected by magic bytes (mp4 under webm mime)', sniffed.status === 200 && sniffed.data.mime === 'video/mp4' && sniffed.data.url.endsWith('.mp4'), JSON.stringify(sniffed.data))
  const garbage = await api('POST', '/api/media/video', { video: 'data:video/mp4;base64,' + Buffer.from('not-a-video').toString('base64') }, token)
  check('garbage video rejected', garbage.status === 400, String(garbage.status))
  const badData = await api('POST', '/api/media/video', { video: 'not-a-data-url' }, token)
  check('bad payload rejected', badData.status === 400, String(badData.status))
  const noAuth = await api('POST', '/api/media/video', { video: `data:video/webm;base64,${WEBM_B64}` })
  check('video upload requires auth', noAuth.status === 401, String(noAuth.status))

  const thumb = await api('POST', '/api/media/upload', { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }, token)
  check('thumbnail upload', thumb.status === 200 && thumb.data.url.startsWith('/api/media/'), JSON.stringify(thumb.data))

  // --- отправка видеосообщения ---
  const media = { videoUrl: up.data.url, thumbnailUrl: thumb.data.url, duration: 12.5, width: 720, height: 720, size: up.data.size, mime: 'video/webm' }
  const sent = await api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video', media }, token)
  check('send video message', sent.status === 201 && sent.data.type === 'video', JSON.stringify(sent.data))
  check('media persisted', sent.data.media?.videoUrl === up.data.url && sent.data.media?.duration === 12.5 && sent.data.media?.thumbnailUrl === thumb.data.url, JSON.stringify(sent.data.media))

  const history = await api('GET', `/api/chats/${chatId}/messages`, null, tokenB)
  check('video visible to member', history.data.some(m => m.id === sent.data.id && m.media?.videoUrl === up.data.url), JSON.stringify(history.data?.length))

  const chatsB = await api('GET', '/api/chats', null, tokenB)
  const cb = chatsB.data.find(c => c.id === chatId)
  check('chat preview flags video', cb?.lastMessageType === 'video' && cb.lastMessageText === '[videomessage]', JSON.stringify(cb))

  // --- защита от подделки ссылок/длительности ---
  const fake = await api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video', media: { ...media, videoUrl: 'https://evil.example/x.mp4' } }, token)
  check('external video url rejected', fake.status === 400, String(fake.status))
  const noDuration = await api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video', media: { ...media, duration: 0 } }, token)
  check('missing duration rejected', noDuration.status === 400, String(noDuration.status))
  const tooLong = await api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video', media: { ...media, duration: 600 } }, token)
  check('duration clamped to 60s', tooLong.status === 201 && tooLong.data.media.duration === 60, JSON.stringify(tooLong.data?.media))
  const noText = await api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video' }, token)
  check('video without media rejected', noText.status === 400, String(noText.status))
  const emptyText = await api('POST', `/api/chats/${chatId}/messages`, { text: '  ', type: 'text' }, token)
  check('empty text rejected', emptyText.status === 400, String(emptyText.status))

  // --- правки/удаление видеосообщения ---
  const editVideo = await api('PATCH', `/api/messages/${sent.data.id}`, { text: 'hack' }, token)
  check('video not editable', editVideo.status === 403, String(editVideo.status))
  const delAll = await api('DELETE', `/api/messages/${sent.data.id}?mode=all`, null, token)
  check('video delete for all', delAll.status === 200, String(delAll.status))
  const historyAfter = await api('GET', `/api/chats/${chatId}/messages`, null, tokenB)
  check('video hidden after delete-all', !historyAfter.data.some(m => m.id === sent.data.id))

  // --- WebSocket: видеосообщение приходит реcipенту ---
  const wsOk = await new Promise((resolve) => {
    let s
    try { s = require('/Users/snipgoat/maxandra/frontend/node_modules/socket.io-client')('http://localhost:3000', { path: '/ws', transports: ['websocket'], auth: { token: tokenB } }) } catch { return resolve('skip') }
    const timer = setTimeout(() => { s.close(); resolve(false) }, 8000)
    s.on('connect', () => console.log('   ws connected'))
    s.on('message:new', (e) => { if (e?.message?.type === 'video') { clearTimeout(timer); s.close(); resolve(true) } })
    setTimeout(() => api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video', media: { videoUrl: up.data.url, duration: 3 } }, token), 1500)
  })
  check('ws delivers video message', wsOk === true, String(wsOk))

  console.log(results.join('\n'))
  const failed = results.filter(r => r.startsWith('FAIL')).length
  console.log(`\n${results.length - failed}/${results.length} passed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
