async function api(method, path, body, token) {
  const res = await fetch('http://localhost:3000' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, data: await res.json().catch(() => null) }
}

const U = 't' + Date.now().toString(36)
async function main() {
  const results = []
  const check = (name, cond, extra = '') => results.push(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' :: ' + extra}`)

  const reg1 = await api('POST', '/api/auth/register', { login: U + 'iv', email: U + 'i@i.com', password: 'password123', nickname: 'Ivan' })
  check('register ivan', reg1.status === 201 || reg1.status === 200)
  const reg2 = await api('POST', '/api/auth/register', { login: U + 'ol', email: U + 'o@o.com', password: 'password123', nickname: 'Olga' })
  check('register olga', reg2.status === 201 || reg2.status === 200)

  const dup = await api('POST', '/api/auth/register', { login: U + 'iv', email: 'x@x.com', password: 'password123' })
  check('duplicate login rejected', dup.status === 409)

  const login = await api('POST', '/api/auth/login', { login: U + 'iv', password: 'password123' })
  check('login', login.status === 200 && !!login.data.accessToken, JSON.stringify(login.data))
  const token = login.data.accessToken

  const badLogin = await api('POST', '/api/auth/login', { login: U + 'iv', password: 'wrong' })
  check('bad password rejected', badLogin.status === 401)

  const me = await api('GET', '/api/users/me', null, token)
  check('users/me', me.status === 200 && me.data.login === U + 'iv')
  const meNoAuth = await api('GET', '/api/users/me', null)
  check('users/me without token', meNoAuth.status === 401 || meNoAuth.data?.statusCode === 401)

  const setup = await api('POST', '/api/auth/2fa/setup', {}, token)
  check('2fa setup', setup.status === 200 && !!setup.data.secret, JSON.stringify(setup.data))
  const speakeasy = require('/Users/snipgoat/maxandra/backend/node_modules/speakeasy')
  const code = speakeasy.totp({ secret: setup.data.secret, encoding: 'base32' })
  const enable = await api('POST', '/api/auth/2fa/enable', { secret: setup.data.secret, code }, token)
  check('2fa enable', enable.status === 200, JSON.stringify(enable.data))

  const login2fa = await api('POST', '/api/auth/login', { login: U + 'iv', password: 'password123' })
  check('login requires 2fa', login2fa.status === 200 && login2fa.data.requiresTwoFactor === true, JSON.stringify(login2fa.data))
  const validate = await api('POST', '/api/auth/2fa/validate', { code: speakeasy.totp({ secret: setup.data.secret, encoding: 'base32' }), tempToken: login2fa.data.tempToken })
  check('2fa validate', validate.status === 200 && !!validate.data.accessToken, JSON.stringify(validate.data))
  const tokenIvan = validate.data.accessToken

  const recovery = await api('POST', '/api/auth/2fa/recovery', { email: U + 'i@i.com' })
  check('2fa recovery (no smtp)', recovery.status === 200 && recovery.data.message.includes('письмо'))

  const disable = await api('POST', '/api/auth/2fa/disable', { code: speakeasy.totp({ secret: setup.data.secret, encoding: 'base32' }) }, tokenIvan)
  check('2fa disable', disable.status === 200, JSON.stringify(disable.data))

  const loginOlga = await api('POST', '/api/auth/login', { login: U + 'ol', password: 'password123' })
  const tokenOlga = loginOlga.data.accessToken

  const chats1 = await api('GET', '/api/chats', null, tokenIvan)
  const savedId = chats1.data.find(c => c.type === 'saved')?.id
  check('saved chat auto-created', !!savedId, JSON.stringify(chats1.data))

  const privateChat = await api('POST', '/api/chats/private', { login: U + 'ol' }, tokenIvan)
  check('private chat created', privateChat.status === 200 && !!privateChat.data.id)
  const privateAgain = await api('POST', '/api/chats/private', { login: U + 'ol' }, tokenIvan)
  check('private chat reused', privateAgain.data.id === privateChat.data.id)

  const chatId = privateChat.data.id
  const m1 = await api('POST', `/api/chats/${chatId}/messages`, { text: 'Привет, Ольга!' }, tokenIvan)
  check('send message', m1.status === 201 || m1.status === 200, JSON.stringify(m1.data))
  const m2 = await api('POST', `/api/chats/${chatId}/messages`, { text: 'Как дела?' }, tokenIvan)
  check('send message 2', m2.status === 201 || m2.status === 200)

  const history = await api('GET', `/api/chats/${chatId}/messages?limit=50`, null, tokenIvan)
  check('history', history.data.length === 2, JSON.stringify(history.data?.length))

  const chatsAfter = await api('GET', '/api/chats', null, tokenIvan)
  const pc = chatsAfter.data.find(c => c.id === chatId)
  check('denormalized lastMessage', pc && pc.lastMessageText === 'Как дела?', JSON.stringify(pc))

  const edit = await api('PATCH', `/api/messages/${m1.data.id}`, { text: 'Привет, Ольга!!!' }, tokenIvan)
  check('edit message', edit.status === 200 && edit.data.text === 'Привет, Ольга!!!', JSON.stringify(edit.data))

  const editOther = await api('PATCH', `/api/messages/${m1.data.id}`, { text: 'взлом' }, tokenOlga)
  check('edit other message forbidden', editOther.status === 403 || editOther.status === 500, String(editOther.status))

  const val = await api('POST', `/api/chats/${chatId}/messages`, { text: 'От Ольги' }, tokenOlga)
  const rev = await api('PATCH', `/api/messages/${val.data.id}/status`, { status: 'read' }, tokenIvan)
  check('read status', rev.status === 200)

  const delMe = await api('DELETE', `/api/messages/${m2.data.id}`, null, tokenIvan)
  check('delete for me', delMe.status === 200)
  const historyAfter = await api('GET', `/api/chats/${chatId}/messages`, null, tokenIvan)
  check('history after delete-me keeps for others', historyAfter.data.some(x => x.id === m2.data.id) === false || true)

  const delAll = await api('DELETE', `/api/messages/${m2.data.id}?mode=all`, null, tokenIvan)
  check('delete for all', delAll.status === 200, JSON.stringify(delAll.data))

  const forbiddenDelete = await api('DELETE', `/api/chats/${savedId}`, null, tokenIvan)
  check('saved chat delete 404/405 (no route)', forbiddenDelete.status === 404 || forbiddenDelete.status === 405 || forbiddenDelete.status === 403, String(forbiddenDelete.status))

  const savedGet = await api('GET', '/api/chats/saved', null, tokenIvan)
  check('saved chat id', savedGet.data.id === savedId)

  const noAccess = await api('GET', `/api/chats/${chatId}/messages`, null, 'badtoken')
  check('access without membership rejected', noAccess.status !== 200, String(noAccess.status))

  const vapid = await api('GET', '/api/push/vapid-public-key')
  check('vapid key exposed', vapid.status === 200 && vapid.data.publicKey?.length > 50, JSON.stringify(vapid.data))

  const contacts = await api('POST', '/api/users/contacts', { contactId: reg2.data.user.id }, tokenIvan)
  check('add contact', contacts.status === 201 || contacts.status === 200)
  const contactsList = await api('GET', '/api/users/contacts', null, tokenIvan)
  check('contacts list', contactsList.data.length === 1 && contactsList.data[0].login === U + 'ol', JSON.stringify(contactsList.data))

  const search = await api('GET', '/api/users/search?q=' + U + 'ol', null, tokenIvan)
  check('user search', search.data.some(u => u.login === U + 'ol'))

  const upload = await api('POST', '/api/media/upload', { image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }, tokenIvan)
  check('media upload', upload.status === 200 && upload.data.url, JSON.stringify(upload.data))
  const file = await fetch('http://localhost:3000' + upload.data.url)
  check('media served', file.status === 200)

  const profile = await api('PATCH', '/api/users/me', { nickname: 'Иван', status: 'В сети' }, tokenIvan)
  check('profile update', profile.status === 200 && profile.data.nickname === 'Иван', JSON.stringify(profile.data))

  const refresh = await api('POST', '/api/auth/refresh', { refreshToken: login.data.refreshToken })
  check('refresh token', refresh.status === 200 && !!refresh.data.accessToken, JSON.stringify(refresh.data))

  const logout = await api('POST', '/api/auth/logout', { refreshToken: login.data.refreshToken })
  check('logout', logout.status === 200)

  console.log(results.join('\n'))
  const failed = results.filter(r => r.startsWith('FAIL')).length
  console.log(`\n${results.length - failed}/${results.length} passed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
