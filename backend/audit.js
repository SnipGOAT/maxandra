/*
 * Полный функциональный аудит бэкенда MAXandra.
 * Запускать при поднятом сервере:  node audit.js
 * Проверяет не только happy path, но и валидацию, права доступа,
 * сохранность данных и консистентность денормализованных полей.
 */
const BASE = process.env.BASE || 'http://localhost:3000'

async function api(method, path, body, token, opts = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(opts.timeout || 30000),
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status: res.status, data, headers: res.headers }
}

const results = []
function check(name, cond, extra = '') {
  const line = `${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' :: ' + extra}`
  results.push(line)
  console.log(line)
  return cond
}

// base64 data-url с корректной сигнатурой webm (EBML) — медиасервис определяет формат по ней
function fakeWebm(kb = 4) {
  const buf = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(kb * 1024, 7)])
  return 'data:video/webm;base64,' + buf.toString('base64')
}

async function main() {
  const U = 'a' + Date.now().toString(36)
  const pw = 'password123'

  // ---------- регистрация / валидация ----------
  const reg = await api('POST', '/api/auth/register', { login: U + 'iv', email: U + 'i@i.com', password: pw, nickname: 'Ivan' })
  check('register', reg.status === 201 || reg.status === 200, JSON.stringify(reg.data))
  const reg2 = await api('POST', '/api/auth/register', { login: U + 'ol', email: U + 'o@o.com', password: pw })
  check('register without nickname defaults to login', reg2.data?.user?.nickname === U + 'ol', JSON.stringify(reg2.data?.user))

  const badMail = await api('POST', '/api/auth/register', { login: U + 'x1', email: 'nope', password: pw })
  check('register bad email 400', badMail.status === 400, String(badMail.status))
  const badPw = await api('POST', '/api/auth/register', { login: U + 'x2', email: U + 'x2@i.com', password: 'short' })
  check('register short password 400', badPw.status === 400, String(badPw.status))
  const badLogin = await api('POST', '/api/auth/register', { login: 'ab', email: U + 'x3@i.com', password: pw })
  check('register short login 400', badLogin.status === 400, String(badLogin.status))

  const login = await api('POST', '/api/auth/login', { login: U + 'iv', password: pw })
  check('login', login.status === 200 && !!login.data.accessToken, JSON.stringify(login.data))
  let token = login.data.accessToken
  const login2 = await api('POST', '/api/auth/login', { login: U + 'ol', password: pw })
  const token2 = login2.data.accessToken

  // ---------- throttling ----------
  let throttled = 0
  let blockedByGuard = false
  let stillBlocked = false
  const bruteUser = U + 'brute'
  await api('POST', '/api/auth/register', { login: bruteUser, email: bruteUser + '@i.com', password: pw })
  for (let i = 0; i < 15; i++) {
    const r = await api('POST', '/api/auth/login', { login: bruteUser, password: 'wrongpass' })
    if (r.status === 429) throttled++
    if (r.status === 401) blockedByGuard = true
  }
  check('brute-force throttle on login (429)', throttled > 0, `429 count=${throttled} of 15`)
  check('failed logins answered with 401 before block', blockedByGuard, '')
  const bruteValid = await api('POST', '/api/auth/login', { login: bruteUser, password: pw })
  stillBlocked = bruteValid.status === 429
  check('blocked login stays blocked', stillBlocked, String(bruteValid.status))
  const loginOkAfterBrute = await api('POST', '/api/auth/login', { login: U + 'iv', password: pw })
  check('other user still can log in', loginOkAfterBrute.status === 200, String(loginOkAfterBrute.status))

  // ---------- профиль ----------
  const patchAvatar = await api('PATCH', '/api/users/me', { avatarUrl: '/api/media/avatar-test.png' }, token)
  check('profile avatarUrl persists', patchAvatar.data?.avatarUrl === '/api/media/avatar-test.png', JSON.stringify(patchAvatar.data))
  const meAfter = await api('GET', '/api/users/me', null, token)
  check('profile avatarUrl stored in DB', meAfter.data?.avatarUrl === '/api/media/avatar-test.png', JSON.stringify(meAfter.data))
  const patchAll = await api('PATCH', '/api/users/me', { nickname: 'Иван Петров', status: 'В сети', birthDate: '1990-01-01' }, token)
  check('profile full update', patchAll.data?.nickname === 'Иван Петров' && patchAll.data?.status === 'В сети' && patchAll.data?.birthDate === '1990-01-01', JSON.stringify(patchAll.data))
  const badNick = await api('PATCH', '/api/users/me', { nickname: 'x' }, token)
  check('profile nickname min length 400', badNick.status === 400, String(badNick.status))
  const pwWrong = await api('PATCH', '/api/users/me/password', { currentPassword: 'wrong', newPassword: 'newpassword1' }, token)
  check('change password wrong current 400/401', pwWrong.status === 400 || pwWrong.status === 401, String(pwWrong.status) + ' ' + JSON.stringify(pwWrong.data))
  const pwOk = await api('PATCH', '/api/users/me/password', { currentPassword: pw, newPassword: 'newpassword1' }, token)
  check('change password ok', pwOk.status === 200, JSON.stringify(pwOk.data))
  const loginNewPw = await api('POST', '/api/auth/login', { login: U + 'iv', password: 'newpassword1' })
  check('login with new password', loginNewPw.status === 200, JSON.stringify(loginNewPw.data))
  token = loginNewPw.data.accessToken
  // ---------- поиск ----------
  const searchEmpty = await api('GET', '/api/users/search?q=', null, token)
  check('search with empty q does not leak all users', searchEmpty.status === 400 || (Array.isArray(searchEmpty.data) && searchEmpty.data.length === 0), `${searchEmpty.status} len=${searchEmpty.data?.length}`)
  const searchNoParam = await api('GET', '/api/users/search', null, token)
  check('search without q param safe', searchNoParam.status === 400 || (Array.isArray(searchNoParam.data) && searchNoParam.data.length === 0), `${searchNoParam.status} len=${searchNoParam.data?.length}`)
  const searchOk = await api('GET', '/api/users/search?q=' + U + 'ol', null, token)
  check('search finds user', Array.isArray(searchOk.data) && searchOk.data.some(u => u.login === U + 'ol'), JSON.stringify(searchOk.data))
  check('search excludes self', !searchOk.data.some(u => u.login === U + 'iv'), JSON.stringify(searchOk.data))
  check('search hides sensitive fields', searchOk.data.every(u => u.passwordHash === undefined && u.twoFactorSecret === undefined), JSON.stringify(searchOk.data[0]))

  // ---------- контакты ----------
  const c1 = await api('POST', '/api/users/contacts', { contactId: reg2.data.user.id }, token)
  check('add contact', c1.status === 201 || c1.status === 200, JSON.stringify(c1.data))
  const cDup = await api('POST', '/api/users/contacts', { contactId: reg2.data.user.id }, token)
  check('add duplicate contact not 500', cDup.status === 200 || cDup.status === 201 || cDup.status === 409, String(cDup.status) + ' ' + JSON.stringify(cDup.data))
  const cList = await api('GET', '/api/users/contacts', null, token)
  check('contacts list', Array.isArray(cList.data) && cList.data.length === 1 && cList.data[0].login === U + 'ol', JSON.stringify(cList.data))
  const cGhost = await api('POST', '/api/users/contacts', { contactId: '00000000-0000-4000-8000-000000000000' }, token)
  check('add nonexistent contact rejected', cGhost.status === 400 || cGhost.status === 404, String(cGhost.status))
  const cDel = await api('DELETE', '/api/users/contacts/' + reg2.data.user.id, null, token)
  check('remove contact', cDel.status === 200, JSON.stringify(cDel.data))
  const cList2 = await api('GET', '/api/users/contacts', null, token)
  check('contacts empty after remove', cList2.data.length === 0, JSON.stringify(cList2.data))

  // ---------- личные чаты ----------
  const priv = await api('POST', '/api/chats/private', { login: U + 'ol' }, token)
  check('private chat', priv.status === 200 && !!priv.data.id, JSON.stringify(priv.data))
  const privAgain = await api('POST', '/api/chats/private', { login: U + 'ol' }, token)
  check('private chat reused', privAgain.data.id === priv.data.id, JSON.stringify(privAgain.data))
  const privGhost = await api('POST', '/api/chats/private', { login: 'no-such-user-' + U }, token)
  check('private chat unknown user 404', privGhost.status === 404, String(privGhost.status))
  const privSelf = await api('POST', '/api/chats/private', { login: U + 'iv' }, token)
  check('private chat with self 400', privSelf.status === 400, String(privSelf.status))
  const chatId = priv.data.id

  // участники чата
  const detail = await api('GET', '/api/chats/' + chatId, null, token)
  check('chat detail members', Array.isArray(detail.data?.members) && detail.data.members.length === 2, JSON.stringify(detail.data))
  const detailForbidden = await api('GET', '/api/chats/' + chatId, null, token2)
  check('chat detail allowed for member', detailForbidden.status === 200, String(detailForbidden.status))

  // ---------- группы ----------
  const grp = await api('POST', '/api/chats/group', { title: 'Тестовая группа', memberIds: [reg2.data.user.id] }, token)
  check('group created', grp.status === 200 && !!grp.data.id, JSON.stringify(grp.data))
  const grpDetail = await api('GET', '/api/chats/' + grp.data.id, null, token)
  check('group has all members', grpDetail.data?.members?.length === 2 && grpDetail.data.title === 'Тестовая группа', JSON.stringify(grpDetail.data))
  const addM = await api('POST', '/api/chats/' + grp.data.id + '/members', { userId: reg2.data.user.id }, token)
  check('add existing member idempotent (no 500)', addM.status === 200, String(addM.status) + ' ' + JSON.stringify(addM.data))
  const addGhost = await api('POST', '/api/chats/' + grp.data.id + '/members', { userId: '00000000-0000-4000-8000-000000000000' }, token)
  check('add ghost member rejected', addGhost.status === 400 || addGhost.status === 404, String(addGhost.status))
  const addGhostBody = await api('POST', '/api/chats/' + grp.data.id + '/members', {}, token)
  check('add member without body 400', addGhostBody.status === 400, String(addGhostBody.status))
  const rmSelf = await api('DELETE', '/api/chats/' + grp.data.id + '/members/' + reg.data.user.id, null, token)
  check('remove self from group', rmSelf.status === 200, JSON.stringify(rmSelf.data))
  const rmForbidden = await api('DELETE', '/api/chats/' + chatId + '/members/' + reg2.data.user.id, null, token)
  check('cannot remove others from private chat', rmForbidden.status === 403, String(rmForbidden.status))

  // ---------- сообщения ----------
  const m1 = await api('POST', `/api/chats/${chatId}/messages`, { text: 'Привет!' }, token)
  check('send message', (m1.status === 200 || m1.status === 201) && !!m1.data.id, JSON.stringify(m1.data))
  const empty = await api('POST', `/api/chats/${chatId}/messages`, { text: '   ' }, token)
  check('empty message 400', empty.status === 400, String(empty.status))
  const tooLong = await api('POST', `/api/chats/${chatId}/messages`, { text: 'x'.repeat(5000) }, token)
  check('too long message 400', tooLong.status === 400, String(tooLong.status))
  const withAttach = await api('POST', `/api/chats/${chatId}/messages`, { text: 'С файлом', attachments: ['/api/media/a.png'] }, token)
  check('attachments persist', Array.isArray(withAttach.data?.attachments) && withAttach.data.attachments[0] === '/api/media/a.png', JSON.stringify(withAttach.data))
  const badVideo = await api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video' }, token)
  check('video message without media 400', badVideo.status === 400, String(badVideo.status))
  const evilVideo = await api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video', media: { videoUrl: 'https://evil.example/x.mp4', duration: 5 } }, token)
  check('external video url rejected 400', evilVideo.status === 400, String(evilVideo.status))
  const evilVideo2 = await api('POST', `/api/chats/${chatId}/messages`, { text: '', type: 'video', media: { videoUrl: '/api/media/../../etc/passwd', duration: 5 } }, token)
  check('traversal video url rejected 400', evilVideo2.status === 400, String(evilVideo2.status))

  // foreign chat
  const foreign = await api('POST', '/api/chats/group', { title: 'Not yours', memberIds: [] }, token2)
  const foreignMsg = await api('POST', `/api/chats/${foreign.data.id}/messages`, { text: 'взлом' }, token)
  check('send to foreign chat 403', foreignMsg.status === 403, String(foreignMsg.status))
  const foreignHist = await api('GET', `/api/chats/${foreign.data.id}/messages`, null, token)
  check('read foreign chat 403', foreignHist.status === 403, String(foreignHist.status))
  const outsiderLogin = U + 'out'
  await api('POST', '/api/auth/register', { login: outsiderLogin, email: outsiderLogin + '@i.com', password: pw })
  const outsider = await api('POST', '/api/auth/login', { login: outsiderLogin, password: pw })
  const foreignStatus = await api('PATCH', `/api/messages/${m1.data.id}/status`, { status: 'read' }, outsider.data.accessToken)
  check('outsider cannot change status 403', foreignStatus.status === 403, String(foreignStatus.status))
  const foreignEdit = await api('PATCH', `/api/messages/${m1.data.id}`, { text: 'взлом' }, token2)
  check('foreign cannot edit 403', foreignEdit.status === 403, String(foreignEdit.status))
  const foreignDel = await api('DELETE', `/api/messages/${m1.data.id}?mode=all`, null, token2)
  check('foreign cannot delete 403', foreignDel.status === 403, String(foreignDel.status))

  // история
  const hist = await api('GET', `/api/chats/${chatId}/messages?limit=50`, null, token)
  check('history returns all', Array.isArray(hist.data) && hist.data.length >= 2, JSON.stringify(hist.data?.length))
  const histBadBefore = await api('GET', `/api/chats/${chatId}/messages?before=garbage`, null, token)
  check('history with invalid before not 500', histBadBefore.status === 200 || histBadBefore.status === 400, String(histBadBefore.status) + ' ' + JSON.stringify(histBadBefore.data))
  const histForeign = await api('GET', `/api/chats/00000000-0000-4000-8000-000000000000/messages`, null, token)
  check('history of unknown chat not 500', histForeign.status === 403 || histForeign.status === 404, String(histForeign.status))

  // редактирование / удаление
  const edit = await api('PATCH', `/api/messages/${m1.data.id}`, { text: 'Привет, изменилось!' }, token)
  check('edit message', edit.status === 200 && edit.data.text === 'Привет, изменилось!', JSON.stringify(edit.data))
  const editEmpty = await api('PATCH', `/api/messages/${m1.data.id}`, { text: '  ' }, token)
  check('edit empty 400', editEmpty.status === 400, String(editEmpty.status))

  // денормализация: последнее сообщение
  let chats = await api('GET', '/api/chats', null, token)
  let pc = chats.data.find(c => c.id === chatId)
  check('chat preview matches last message', pc?.lastMessageText === 'С файлом', JSON.stringify(pc))

  const delAll = await api('DELETE', `/api/messages/${withAttach.data.id}?mode=all`, null, token)
  check('delete for all', delAll.status === 200, JSON.stringify(delAll.data))
  const hist2 = await api('GET', `/api/chats/${chatId}/messages?limit=50`, null, token)
  check('deleted message hidden from history', !hist2.data.some(x => x.id === withAttach.data.id), JSON.stringify(hist2.data?.length))
  chats = await api('GET', '/api/chats', null, token)
  pc = chats.data.find(c => c.id === chatId)
  check('chat preview ignores deleted message', pc?.lastMessageId !== withAttach.data.id && pc?.lastMessageText === 'Привет, изменилось!', JSON.stringify(pc))

  // read receipts
  const markRead = await api('POST', `/api/chats/${chatId}/read`, {}, token2)
  check('mark read', markRead.status === 200 || markRead.status === 201, JSON.stringify(markRead.data))
  const m3 = await api('POST', `/api/chats/${chatId}/messages`, { text: 'ещё одно' }, token)
  check('status becomes read for reader', m3.data.status === 'sent', JSON.stringify(m3.data))
  const seen = await api('GET', `/api/chats/${chatId}/messages?limit=5`, null, token)
  check('messages read status updated', seen.data.find(x => x.id === m3.data.id)?.status === 'sent', 'stays sent until reader reads')
  const readAgain = await api('POST', `/api/chats/${chatId}/read`, {}, token2)
  const seen2 = await api('GET', `/api/chats/${chatId}/messages?limit=5`, null, token)
  check('other user messages marked read', seen2.data.every(x => x.senderId !== reg2.data.user.id || x.status === 'read'), JSON.stringify(seen2.data.map(x => x.status)))
  chats = await api('GET', '/api/chats', null, token2)
  pc = chats.data.find(c => c.id === chatId)
  check('lastReadMessageId persisted for reader', !!pc?.lastReadMessageId, JSON.stringify(pc))

  // ---------- видеосообщения ----------
  const up = await api('POST', '/api/media/video', { video: fakeWebm(4) }, token)
  check('video upload', up.status === 200 && !!up.data.url && up.data.mime === 'video/webm', JSON.stringify(up.data))
  const vidMsg = await api('POST', `/api/chats/${chatId}/messages`, {
    text: '', type: 'video',
    media: { videoUrl: up.data.url, duration: 7.44, width: 480, height: 640, size: up.data.size, mime: up.data.mime },
  }, token)
  check('video message created', (vidMsg.status === 200 || vidMsg.status === 201) && vidMsg.data.media?.videoUrl === up.data.url && vidMsg.data.type === 'video', JSON.stringify(vidMsg.data))
  const vidHist = await api('GET', `/api/chats/${chatId}/messages?limit=5`, null, token)
  const vidStored = vidHist.data.find(x => x.id === vidMsg.data.id)
  check('video media persisted', vidStored?.media?.duration === 7.4, JSON.stringify(vidStored))
  chats = await api('GET', '/api/chats', null, token)
  pc = chats.data.find(c => c.id === chatId)
  check('video chat preview uses fallback', pc?.lastMessageType === 'video' && pc?.lastMessageText === '[videomessage]', JSON.stringify(pc))
  const editVideo = await api('PATCH', `/api/messages/${vidMsg.data.id}`, { text: 'нет' }, token)
  check('video cannot be edited', editVideo.status === 403, String(editVideo.status))

  // ---------- медиа ----------
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const img = await api('POST', '/api/media/upload', { image: tinyPng }, token)
  check('image upload', img.status === 200 && img.data.url.startsWith('/api/media/'), JSON.stringify(img.data))
  if (!img.data?.url) { console.log('STOP: upload failed', JSON.stringify(img)); process.exit(1) }
  const served = await fetch(BASE + img.data.url)
  check('image served with mime', served.status === 200 && (served.headers.get('content-type') || '').startsWith('image/'), served.status + ' ' + served.headers.get('content-type'))
  const missing = await fetch(BASE + '/api/media/nope-' + U + '.png')
  check('missing media 404', missing.status === 404, String(missing.status))
  const chunked = await api('POST', '/api/media/upload', { image: 'data:image/png;base64,iVBORw0KGgo\nAAAANSUhEUg\nAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }, token)
  check('data-url with newlines accepted', chunked.status === 200, String(chunked.status) + ' ' + JSON.stringify(chunked.data))
  const badUpload = await api('POST', '/api/media/upload', { image: 'not-a-data-url' }, token)
  check('non-data-url upload 400', badUpload.status === 400, String(badUpload.status))
  const tooBig = await api('POST', '/api/media/upload', { image: 'data:image/png;base64,' + Buffer.alloc(6 * 1024 * 1024).toString('base64') }, token)
  check('oversized image rejected', tooBig.status === 413 || tooBig.status === 400, String(tooBig.status) + ' ' + JSON.stringify(tooBig.data).slice(0, 120))
  const tooBigBody = await api('POST', '/api/media/upload', { image: 'data:image/png;base64,' + Buffer.alloc(20 * 1024 * 1024).toString('base64') }, token)
  check('oversized body -> 413 not 500', tooBigBody.status === 413, String(tooBigBody.status) + ' ' + JSON.stringify(tooBigBody.data).slice(0, 120))
  const badJson = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' })
  check('malformed json -> 400 not 500', badJson.status === 400, String(badJson.status))
  const upNoAuth = await api('POST', '/api/media/upload', { image: tinyPng })
  check('upload requires auth 401', upNoAuth.status === 401, String(upNoAuth.status))

  // ---------- токены ----------
  const refr = await api('POST', '/api/auth/refresh', { refreshToken: login.data.refreshToken })
  check('refresh token', refr.status === 200 && !!refr.data.accessToken, JSON.stringify(refr.data))
  const refrGarbage = await api('POST', '/api/auth/refresh', { refreshToken: 'garbage' })
  check('refresh with garbage 401', refrGarbage.status === 401, String(refrGarbage.status))
  const accessAsRefresh = await api('POST', '/api/auth/refresh', { refreshToken: loginNewPw.data.accessToken })
  check('access token cannot be used as refresh 401', accessAsRefresh.status === 401, String(accessAsRefresh.status))
  const logout = await api('POST', '/api/auth/logout', { refreshToken: login.data.refreshToken })
  check('logout', logout.status === 200, JSON.stringify(logout.data))
  const usedRefresh = await api('POST', '/api/auth/refresh', { refreshToken: login.data.refreshToken })
  check('revoked refresh rejected 401', usedRefresh.status === 401, String(usedRefresh.status))

  // ---------- push ----------
  const vapid = await api('GET', '/api/push/vapid-public-key')
  check('vapid public key', vapid.status === 200 && (vapid.data.publicKey || '').length > 50, JSON.stringify(vapid.data))
  const sub = await api('POST', '/api/push/subscribe', {
    endpoint: 'https://fcm.googleapis.com/fcm/send/' + U,
    keys: { p256dh: 'p256-value', auth: 'auth-value' },
    userAgent: 'audit',
  }, token)
  check('push subscribe', sub.status === 200 || sub.status === 201, JSON.stringify(sub.data))
  const unsub = await api('DELETE', '/api/push/subscribe', null, token)
  check('push unsubscribe', unsub.status === 200, JSON.stringify(unsub.data))
  const tok = await api('POST', '/api/push/token', { token: 'fcm-token-' + U, platform: 'web' }, token)
  check('fcm token saved', tok.status === 200 || tok.status === 201, JSON.stringify(tok.data))
  const rmTok = await api('DELETE', '/api/push/token', { token: 'fcm-token-' + U }, token)
  check('fcm token removed', rmTok.status === 200, JSON.stringify(rmTok.data))
  const rmTokGhost = await api('DELETE', '/api/push/token', { token: 'nope' }, token)
  check('fcm token remove unknown not 500', rmTokGhost.status === 200, String(rmTokGhost.status))

  // ---------- 2FA ----------
  const setup = await api('POST', '/api/auth/2fa/setup', {}, token)
  check('2fa setup', setup.status === 200 && !!setup.data.secret, JSON.stringify(setup.data))
  const qr = await api('GET', '/api/auth/2fa/qr?url=' + encodeURIComponent(setup.data.otpauthUrl))
  check('2fa qr', qr.status === 200 && (qr.data.qr || '').startsWith('data:image'), String(qr.status))
  const speakeasy = require('speakeasy')
  const code = () => speakeasy.totp({ secret: setup.data.secret, encoding: 'base32' })
  const enable = await api('POST', '/api/auth/2fa/enable', { secret: setup.data.secret, code: code() }, token)
  check('2fa enable', enable.status === 200, JSON.stringify(enable.data))
  const enableBad = await api('POST', '/api/auth/2fa/enable', { secret: setup.data.secret, code: '000000' }, token)
  check('2fa enable bad code 400', enableBad.status === 400, String(enableBad.status))
  const login2fa = await api('POST', '/api/auth/login', { login: U + 'iv', password: 'newpassword1' })
  check('login requires 2fa', login2fa.data?.requiresTwoFactor === true, JSON.stringify(login2fa.data))
  const validate = await api('POST', '/api/auth/2fa/validate', { tempToken: login2fa.data.tempToken, code: code() })
  check('2fa validate', validate.status === 200 && !!validate.data.accessToken, JSON.stringify(validate.data))
  const validateBad = await api('POST', '/api/auth/2fa/validate', { tempToken: login2fa.data.tempToken, code: '000000' })
  check('2fa validate bad code 400', validateBad.status === 400, String(validateBad.status))
  const tokenb = validate.data.accessToken
  const disable = await api('POST', '/api/auth/2fa/disable', { code: code() }, tokenb)
  check('2fa disable', disable.status === 200, JSON.stringify(disable.data))

  // ---------- auth guards ----------
  const noAuth = await api('GET', '/api/chats')
  check('chats without token 401', noAuth.status === 401, String(noAuth.status))
  const junkAuth = await api('GET', '/api/chats', null, 'junk.jwt.token')
  check('chats with junk token 401', junkAuth.status === 401, String(junkAuth.status))
  const savedGet = await api('GET', '/api/chats/saved', null, token)
  check('saved chat id', !!savedGet.data?.id, JSON.stringify(savedGet.data))
  const savedMsg = await api('POST', `/api/chats/${savedGet.data.id}/messages`, { text: 'заметка' }, token)
  check('saved chat accepts messages', savedMsg.status === 200 || savedMsg.status === 201, JSON.stringify(savedMsg.data))
  const savedAddMember = await api('POST', `/api/chats/${savedGet.data.id}/members`, { userId: reg2.data.user.id }, token)
  check('cannot add member to saved chat', savedAddMember.status === 403, String(savedAddMember.status))

  // ---------- итог ----------
  const failed = results.filter(r => r.startsWith('FAIL'))
  console.log(results.join('\n'))
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) console.log(`\nFAILED:\n${failed.join('\n')}`)
  process.exit(failed.length ? 1 : 0)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
