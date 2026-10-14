/**
 * Расширенный smoke-тест: медиа (фото/файлы/голосовые/видео) и папки чатов.
 * Запуск при живом бэкенде: node smoke-media-folders.js [baseUrl]
 */
const { BASE, api, check, report } = require('./smoke-lib')
const sharp = require('sharp')

const U = 'm' + Date.now().toString(36)

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const PDF_MIN = 'data:application/pdf;base64,JVBERi0xLjQKJQ=='
const EXE_MIN = 'data:application/octet-stream;base64,MZ'

async function registerAndLogin(login, email) {
  await api('POST', '/api/auth/register', { login, email, password: 'password123', nickname: login })
  const { data } = await api('POST', '/api/auth/login', { login, password: 'password123' })
  return data.accessToken
}

async function main() {
  const tokenA = await registerAndLogin(U + 'a', U + 'a@a.com')
  const tokenB = await registerAndLogin(U + 'b', U + 'b@b.com')
  check('register/login A', !!tokenA)
  check('register/login B', !!tokenB)

  // --- загрузки ---
  const img = await api('POST', '/api/media/upload', { image: PNG_1PX }, tokenA)
  check('upload image', img.status === 200 && !!img.data.url, JSON.stringify(img.data))

  const audio = await api('POST', '/api/media/audio', { audio: 'data:audio/webm;base64,' + Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 0, 0, 0]).toString('base64') }, tokenA)
  check('upload audio (webm signature)', audio.status === 200 && /\.(webm|weba)$/.test(audio.data.url) && audio.data.mime === 'audio/webm', JSON.stringify(audio.data))

  const mp3 = await api('POST', '/api/media/audio', { audio: 'data:audio/mpeg;base64,' + Buffer.from('ID3\u0003\u0000\u0000\u0000').toString('base64') }, tokenA)
  check('upload audio (mp3 signature)', mp3.status === 200 && /\.mp3$/.test(mp3.data.url), JSON.stringify(mp3.data))

  const m4a = await api('POST', '/api/media/audio', { audio: 'data:audio/mp4;base64,' + Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]).toString('base64') }, tokenA)
  check('upload audio (m4a/Safari signature)', m4a.status === 200 && /\.m4a$/.test(m4a.data.url) && m4a.data.mime === 'audio/mp4', JSON.stringify(m4a.data))

  // сырой MPEG-кадр (sync 0xFF 0xFB, layer != 00) — должен остаться mp3, а не уйти в aac
  const rawMp3 = await api('POST', '/api/media/audio', { audio: 'data:audio/mpeg;base64,' + Buffer.from([0xff, 0xfb, 0x90, 0x00, 0, 0, 0, 0]).toString('base64') }, tokenA)
  check('upload audio (raw mp3 frame)', rawMp3.status === 200 && /\.mp3$/.test(rawMp3.data.url) && rawMp3.data.mime === 'audio/mpeg', JSON.stringify(rawMp3.data))

  const wavBuf = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WAVEfmt ')])
  const wav = await api('POST', '/api/media/audio', { audio: 'data:audio/wav;base64,' + wavBuf.toString('base64') }, tokenA)
  check('upload audio (wav signature)', wav.status === 200 && /\.wav$/.test(wav.data.url), JSON.stringify(wav.data))

  const badAudio = await api('POST', '/api/media/audio', { audio: 'data:audio/mpeg;base64,' + Buffer.from('not audio at all').toString('base64') }, tokenA)
  check('audio garbage rejected', badAudio.status === 400, String(badAudio.status))

  const doc = await api('POST', '/api/media/file', { file: PDF_MIN, name: 'Отчёт.pdf' }, tokenA)
  check('upload document', doc.status === 200 && doc.data.name === 'Отчёт.pdf' && /\.pdf$/.test(doc.data.url), JSON.stringify(doc))

  const exe = await api('POST', '/api/media/file', { file: EXE_MIN, name: 'virus.exe' }, tokenA)
  check('blocked extension rejected', exe.status === 400, JSON.stringify(exe.data))

  const noName = await api('POST', '/api/media/file', { file: PDF_MIN }, tokenA)
  check('upload file without name ok', noName.status === 200 && noName.data.name.endsWith('.bin'), JSON.stringify(noName.data))

  // байты главнее заявленного заголовка: иначе jpeg с image/png становился .png,
  // а image/mp4 присваивал видео-расширение
  const baseTiny = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#f00' } }).png().toBuffer()
  const pngTiny = baseTiny
  const jpegTiny = await sharp(baseTiny).jpeg().toBuffer()
  const gifTiny = await sharp(baseTiny).gif().toBuffer()
  const webpTiny = await sharp(baseTiny).webp().toBuffer()
  const nameCases = [
    ['png bytes / png header', pngTiny, 'image/png', '.png'],
    ['jpeg bytes / png header', jpegTiny, 'image/png', '.jpg'],
    ['gif bytes / avif header', gifTiny, 'image/avif', '.gif'],
    ['webp bytes / png header', webpTiny, 'image/png', '.webp'],
    ['jpeg bytes / mp4 header', jpegTiny, 'image/mp4', '.jpg'],
  ]
  for (const [label, buf, mime, expectExt] of nameCases) {
    const r = await api('POST', '/api/media/upload', { image: `data:${mime};base64,` + buf.toString('base64') }, tokenA)
    const ext = (r.data?.url || '').match(/\.(\w+)$/)?.[1] || ''
    check(`photo ext from bytes: ${label}`, r.status === 200 && ext === expectExt.slice(1) && r.data.mime?.startsWith('image/'), JSON.stringify(r.data))
  }

  // ISO-контейнеры: avif не должен уходить в видео, mp4 не должен становиться аудио
  const avifTiny = await sharp(baseTiny).avif().toBuffer()
  const avifUp2 = await api('POST', '/api/media/file', { file: 'data:image/avif;base64,' + avifTiny.toString('base64'), name: 'p.avif' }, tokenA)
  check('avif via file route stays image', avifUp2.status === 200 && /\.avif$/.test(avifUp2.data.url), JSON.stringify(avifUp2.data))
  const mp4Bytes = Buffer.concat([Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]), Buffer.alloc(32, 1)])
  const mp4AsAudio = await api('POST', '/api/media/audio', { audio: 'data:audio/mp4;base64,' + mp4Bytes.toString('base64') }, tokenA)
  check('mp4 rejected by audio route', mp4AsAudio.status === 400, String(mp4AsAudio.status))

  // бренд av01 — не «image»: AV1-MP4 не должен переименовываться в .avif
  const av01Box = Buffer.concat([Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), Buffer.from('av01'), Buffer.alloc(32, 1)])
  const av01Up = await api('POST', '/api/media/file', { file: 'data:video/mp4;base64,' + av01Box.toString('base64'), name: 'vid.mp4' }, tokenA)
  check('av01 brand stays video', av01Up.status === 200 && /\.mp4$/.test(av01Up.data.url) && av01Up.data.mime === 'video/mp4', JSON.stringify(av01Up.data))
  const m4aBox2 = Buffer.concat([Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), Buffer.from('M4A '), Buffer.alloc(32, 1)])
  const m4aDoc2 = await api('POST', '/api/media/file', { file: 'data:audio/mp4;base64,' + m4aBox2.toString('base64'), name: 'song.m4a' }, tokenA)
  check('m4a brand stays audio (no demote regression)', m4aDoc2.status === 200 && /\.m4a$/.test(m4aDoc2.data.url) && m4aDoc2.data.mime === 'audio/mp4', JSON.stringify(m4aDoc2.data))

  // MPEG-TS видео не должно блокироваться как .ts (BLOCKED_EXT держит его ради TypeScript)
  // 3 пакета MPEG-TS по 188 байт с синхробайтом 0x47 — этого требует isMpegTs
  const tsBytes = Buffer.alloc(188 * 3, 0);
  for (let i = 0; i < 3; i++) tsBytes[i * 188] = 0x47
  const tsUp = await api('POST', '/api/media/file', { file: 'data:video/mp2t;base64,' + tsBytes.toString('base64'), name: 'stream.ts' }, tokenA)
  check('.ts video container renamed to m2ts', tsUp.status === 200 && /\.m2ts$/.test(tsUp.data.url) && tsUp.data.mime === 'video/mp2t', JSON.stringify(tsUp.data))
  const tsBlocked = await api('POST', '/api/media/file', { file: 'data:text/plain;base64,' + Buffer.from('const x=1').toString('base64'), name: 'index.ts' }, tokenA)
  check('typescript .ts still blocked', tsBlocked.status === 400, String(tsBlocked.status))
  // .ts с видео-типом, но без сигнатуры MPEG-TS — переименование не должно открываться
  const tsFake = Buffer.alloc(188 * 3, 0x41)
  const tsFakeUp = await api('POST', '/api/media/file', { file: 'data:video/mp2t;base64,' + tsFake.toString('base64'), name: 'app.ts' }, tokenA)
  check('.ts with video mime but no TS signature rejected', tsFakeUp.status === 400, String(tsFakeUp.status))
  // аудио-бренд в ISO-контейнере не должен становиться видео
  const m4aBytes = Buffer.concat([Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), Buffer.from('M4A '), Buffer.alloc(32, 1)])
  const m4aDoc = await api('POST', '/api/media/file', { file: 'data:audio/mp4;base64,' + m4aBytes.toString('base64'), name: 'song.m4a' }, tokenA)
  check('m4a brand stays audio', m4aDoc.status === 200 && /\.m4a$/.test(m4aDoc.data.url) && m4aDoc.data.mime === 'audio/mp4' && m4aDoc.data.name === 'song.m4a', JSON.stringify(m4aDoc.data))
  // HEIF-бренды дают одно расширение, а не два разных исхода
  const heif = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), Buffer.from(brand.padEnd(4, ' ').slice(0, 4)), Buffer.alloc(32, 1)])
  let heifOk = true
  for (const brand of ['heic', 'mif1', 'msf1', 'heix', 'heim', 'hevc', 'mif2']) {
    const r = await api('POST', '/api/media/file', { file: 'data:image/heif;base64,' + heif(brand).toString('base64'), name: 'pic.heic' }, tokenA)
    if (r.status !== 200 || !/\.heic$/.test(r.data.url) || r.data.mime !== 'image/heic') { heifOk = false; console.log('heif brand', brand, r.status, JSON.stringify(r.data)) }
  }
  check('all HEIF brands map to .heic', heifOk)
  // .bin-фоллбек: ответной mime честный, в attachment нет случайного имени
  const psdUp = await api('POST', '/api/media/file', { file: 'data:application/octet-stream;base64,' + Buffer.alloc(32, 1).toString('base64'), name: 'art.psd' }, tokenA)
  const psdServed = await fetch(BASE + psdUp.data.url, { method: 'HEAD' })
  check('unknown ext -> .bin with honest mime', psdUp.status === 200 && /\.bin$/.test(psdUp.data.url) && psdUp.data.mime === 'application/octet-stream', JSON.stringify(psdUp.data))
  check('attachment has no random filename', (psdServed.headers.get('content-disposition') || '') === 'attachment', String(psdServed.headers.get('content-disposition')))

  // редкое расширение видео: расширение берём из сигнатуры, иначе файл не играл бы в чате
  const rare = await api('POST', '/api/media/file', { file: 'data:video/x-flv;base64,' + Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]).toString('base64'), name: 'clip.flv' }, tokenA)
  check('rare video ext repaired by signature', rare.status === 200 && /\.webm$/.test(rare.data.url) && rare.data.name === 'clip.webm', JSON.stringify(rare.data))
  const rareServed = await fetch(BASE + rare.data.url, { method: 'HEAD' })
  check('rare video served inline', rareServed.status === 200 && (rareServed.headers.get('content-type') || '').includes('video/webm'), String(rareServed.status) + ' ' + rareServed.headers.get('content-type'))

  // 9 МБ → ~12 МБ base64: общий парсер (12mb) режет раньше сервиса, но отказ гарантирован
  const bigImage = await api('POST', '/api/media/upload', { image: 'data:image/png;base64,' + Buffer.alloc(9 * 1024 * 1024).toString('base64') }, tokenA)
  check('image over 8MB rejected', bigImage.status === 400 || bigImage.status === 413, String(bigImage.status))

  const noAuth = await api('POST', '/api/media/file', { file: PDF_MIN, name: 'x.pdf' })
  check('upload without token 401', noAuth.status === 401, String(noAuth.status))

  const serve = await fetch(BASE + doc.data.url)
  check('file served', serve.status === 200 && (serve.headers.get('content-type') || '').includes('pdf'), String(serve.status) + ' ' + serve.headers.get('content-type'))

  // --- сообщения с вложениями ---
  const chat = await api('POST', '/api/chats/private', { login: U + 'b' }, tokenA)
  const chatId = chat.data.id
  check('private chat', !!chatId)

  const imgMsg = await api('POST', `/api/chats/${chatId}/messages`, { text: 'смотри', attachments: [img.data.url], type: 'image', media: { kind: 'image', files: [{ url: img.data.url, name: 'photo.png', size: 123, mime: 'image/png' }] } }, tokenA)
  check('send image message', imgMsg.status === 201 && imgMsg.data.media?.kind === 'image' && imgMsg.data.media.files[0].name === 'photo.png', JSON.stringify(imgMsg.data))

  const docMsg = await api('POST', `/api/chats/${chatId}/messages`, { text: '', attachments: [doc.data.url], type: 'file', media: { kind: 'file', files: [{ url: doc.data.url, name: 'Отчёт.pdf', size: 456, mime: 'application/pdf' }] } }, tokenA)
  check('send file message', docMsg.status === 201 && docMsg.data.media?.kind === 'file', JSON.stringify(docMsg.data))

  const voiceMsg = await api('POST', `/api/chats/${chatId}/messages`, { text: '', attachments: [audio.data.url], type: 'voice', media: { kind: 'voice', voice: { voiceUrl: audio.data.url, duration: 34.5, waveform: [0.2, 0.9, 1], size: 12000, mime: 'audio/webm' } } }, tokenA)
  check('send voice message', voiceMsg.status === 201 && voiceMsg.data.media?.kind === 'voice' && voiceMsg.data.media.voice.duration === 34.5, JSON.stringify(voiceMsg.data))

  const badVoice = await api('POST', `/api/chats/${chatId}/messages`, { text: '', attachments: [audio.data.url], type: 'voice', media: { kind: 'voice', voice: { voiceUrl: audio.data.url, duration: 0, waveform: [], size: 0, mime: 'audio/webm' } } }, tokenA)
  check('voice without duration rejected', badVoice.status === 400, JSON.stringify(badVoice.data))

  const badVoiceUrl = await api('POST', `/api/chats/${chatId}/messages`, { text: '', attachments: [], type: 'voice', media: { kind: 'voice', voice: { voiceUrl: audio.data.url, duration: 5, waveform: [], size: 1, mime: 'audio/webm' } } }, tokenA)
  check('voice url must be attachment', badVoiceUrl.status === 400, JSON.stringify(badVoiceUrl.data))

  const badType = await api('POST', `/api/chats/${chatId}/messages`, { text: 'x', type: 'sticker' }, tokenA)
  check('unknown type rejected', badType.status === 400, String(badType.status))

  const emptyText = await api('POST', `/api/chats/${chatId}/messages`, { text: '   ' }, tokenA)
  check('empty text rejected', emptyText.status === 400, String(emptyText.status))

  // доступ к чужому чату: saved-чат пользователя A недоступен пользователю B
  const savedId = (await api('GET', '/api/chats/saved', null, tokenA)).data.id
  const foreign = await api('POST', `/api/chats/${savedId}/messages`, { text: 'взлом' }, tokenB)
  check('non-member cannot post', foreign.status === 403 || foreign.status === 500, String(foreign.status))

  // имя изображения должно соответствовать байтам: avif/tiff объявленным jpeg тоже
  const tiffAsJpeg = await sharp(baseTiny).tiff().toBuffer()
  const avifUp = await api('POST', '/api/media/upload', { image: 'data:image/avif;base64,' + avifTiny.toString('base64') }, tokenA)
  check('avif keeps avif name', avifUp.status === 200 && /\.avif$/.test(avifUp.data.url), JSON.stringify(avifUp.data))
  const avifServed = await fetch(BASE + avifUp.data.url, { method: 'HEAD' })
  check('avif served inline', (avifServed.headers.get('content-type') || '').includes('image/avif') && !avifServed.headers.get('content-disposition'), String(avifServed.status))
  const tiffUp = await api('POST', '/api/media/upload', { image: 'data:image/jpeg;base64,' + tiffAsJpeg.toString('base64') }, tokenA)
  check('tiff bytes win over declared mime', tiffUp.status === 200 && /\.tiff$/.test(tiffUp.data.url), JSON.stringify(tiffUp.data))

  // --- превью чата ---
  const chats = await api('GET', '/api/chats', null, tokenA)
  const pc = chats.data.find(c => c.id === chatId)
  check('chat preview voice', pc?.lastMessageText === 'Голосовое сообщение', JSON.stringify(pc))
  check('chat lastMessageType voice', pc?.lastMessageType === 'voice', JSON.stringify(pc))
  // код и деталь подписи отдаются отдельно — клиент переводит ключ, а не парсит русский текст
  check('chat lastMessageLabel voice', pc?.lastMessageLabel === 'voiceMessage', JSON.stringify(pc))
  check('chat lastMessageDetail empty', pc?.lastMessageDetail == null, JSON.stringify(pc))

  // файл с именем: деталь превью = имя файла
  await api('POST', `/api/chats/${chatId}/messages`, { text: '', attachments: [doc.data.url], type: 'file', media: { kind: 'file', files: [{ url: doc.data.url, name: 'Отчёт.pdf', size: 10, mime: 'application/pdf' }] } }, tokenA)
  const chatFile = (await api('GET', '/api/chats', null, tokenA)).data.find(c => c.id === chatId)
  check('file preview label', chatFile?.lastMessageLabel === 'file' && chatFile?.lastMessageIsService === true, JSON.stringify(chatFile))
  check('file preview detail is filename', chatFile?.lastMessageDetail === 'Отчёт.pdf', JSON.stringify(chatFile))

  // две картинки в одном сообщении: деталь = количество
  const img2 = (await api('POST', '/api/media/upload', { image: PNG_1PX }, tokenA)).data
  await api('POST', `/api/chats/${chatId}/messages`, { text: '', attachments: [img.data.url, img2.url], type: 'image', media: { kind: 'image', files: [{ url: img.data.url, name: 'a.png', size: 1, mime: 'image/png' }, { url: img2.url, name: 'b.png', size: 1, mime: 'image/png' }] } }, tokenA)
  const chatImgs = (await api('GET', '/api/chats', null, tokenA)).data.find(c => c.id === chatId)
  check('image preview label', chatImgs?.lastMessageLabel === 'photo', JSON.stringify(chatImgs))
  check('image preview detail is count', chatImgs?.lastMessageDetail === '2', JSON.stringify(chatImgs))

  // медиа С подписью автора: label не выставляем, иначе превью показало бы «Фото» вместо подписи
  await api('POST', `/api/chats/${chatId}/messages`, { text: 'Вид с балкона', attachments: [img.data.url], type: 'image', media: { kind: 'image', files: [{ url: img.data.url, name: 'balcony.png', size: 1, mime: 'image/png' }] } }, tokenA)
  const chatCaptioned = (await api('GET', '/api/chats', null, tokenA)).data.find(c => c.id === chatId)
  // метка выставляется и при подписи, но служебность текста говорится явным флагом
  check('captioned media keeps caption', chatCaptioned?.lastMessageText === 'Вид с балкона' && chatCaptioned?.lastMessageLabel === 'photo' && chatCaptioned?.lastMessageIsService === false, JSON.stringify(chatCaptioned))

  // подпись автора, неотличимая от служебной по тексту, не должна теряться
  await api('POST', `/api/chats/${chatId}/messages`, { text: 'Файл · договор.pdf', attachments: [doc.data.url], type: 'file', media: { kind: 'file', files: [{ url: doc.data.url, name: 'Отчёт.pdf', size: 1, mime: 'application/pdf' }] } }, tokenA)
  const chatTricky = (await api('GET', '/api/chats', null, tokenA)).data.find(c => c.id === chatId)
  check('label-looking caption preserved', chatTricky?.lastMessageText === 'Файл · договор.pdf' && chatTricky?.lastMessageIsService === false, JSON.stringify(chatTricky))

  // видео без подписи: в текст уходит служебный fallback, а фронт показывает локализованную метку
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]), Buffer.from('body')])
  const uploadedVideo = (await api('POST', '/api/media/video', { video: 'data:video/webm;base64,' + webm.toString('base64') }, tokenA)).data
  await api('POST', `/api/chats/${chatId}/messages`, { text: '', attachments: [uploadedVideo.url], type: 'video', media: { videoUrl: uploadedVideo.url, duration: 4, size: 10, mime: 'video/webm' } }, tokenA)
  const chatVideo = (await api('GET', '/api/chats', null, tokenA)).data.find(c => c.id === chatId)
  check('video preview keeps fallback + label', chatVideo?.lastMessageType === 'video' && chatVideo?.lastMessageLabel === 'videoMessage', JSON.stringify(chatVideo))

  // медиа без вложений не должно оставлять служебную подпись
  await api('POST', `/api/chats/${chatId}/messages`, { text: 'обычный текст' }, tokenA)
  const chatText = (await api('GET', '/api/chats', null, tokenA)).data.find(c => c.id === chatId)
  check('text message clears label', chatText?.lastMessageLabel == null && chatText?.lastMessageText === 'обычный текст', JSON.stringify(chatText))

  // заголовок личного чата = никнейм собеседника (никнейм = логин при регистрации в тесте)
  const privateChat = (await api('GET', '/api/chats', null, tokenA)).data.find(c => c.id === chatId)
  check('private chat title is peer name', privateChat?.title === U + 'b', JSON.stringify(privateChat))

  // --- папки: палитра принимается полностью, неизвестный цвет — отказ ---
  const PALETTE = ['#5b8cff', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899']
  let paletteOk = true
  const paletteFolders = []
  for (const color of PALETTE) {
    const r = await api('POST', '/api/folders', { name: 'C' + color, color }, tokenA)
    if (r.status === 201 && r.data.color === color) paletteFolders.push(r.data.id)
    else { paletteOk = false; console.log('palette reject', color, r.status, JSON.stringify(r.data)) }
  }
  check('folders accept full palette', paletteOk && paletteFolders.length === PALETTE.length)
  const badColor = await api('POST', '/api/folders', { name: 'bad', color: '#123456' }, tokenA)
  check('unknown folder color rejected', badColor.status === 400, String(badColor.status))
  const badColor2 = await api('POST', '/api/folders', { name: 'bad2', color: 'red' }, tokenA)
  check('non-hex folder color rejected', badColor2.status === 400, String(badColor2.status))
  for (const id of paletteFolders) await api('DELETE', '/api/folders/' + id, null, tokenA)

  // --- папки ---
  const f1 = await api('POST', '/api/folders', { name: 'Работа', color: '#8b5cf6', types: ['private'] }, tokenA)
  check('create folder', f1.status === 201 && f1.data.name === 'Работа' && f1.data.color === '#8b5cf6', JSON.stringify(f1.data))

  const fEmptyName = await api('POST', '/api/folders', { name: '  ' }, tokenA)
  check('folder without name rejected', fEmptyName.status === 400, String(fEmptyName.status))

  // неизвестный цвет — отказ (раньше молча подменялся на дефолтный), отсутствующий — дефолт
  const fBadColor = await api('POST', '/api/folders', { name: 'X', color: '#zzz' }, tokenA)
  check('bad color rejected', fBadColor.status === 400, JSON.stringify(fBadColor.data))
  const fNoColor = await api('POST', '/api/folders', { name: 'noColor' }, tokenA)
  check('folder without color gets default', fNoColor.status === 201 && fNoColor.data.color === '#5b8cff', JSON.stringify(fNoColor.data))
  await api('DELETE', `/api/folders/${fNoColor.data.id}`, null, tokenA)

  const fBadType = await api('POST', '/api/folders', { name: 'Y', types: ['nope'] }, tokenA)
  check('bad type rejected', fBadType.status === 400, JSON.stringify(fBadType.data))

  const f1upd = await api('PATCH', `/api/folders/${f1.data.id}`, { name: 'Работа и учёба', chatIds: [chatId] }, tokenA)
  check('update folder', f1upd.status === 200 && f1upd.data.name === 'Работа и учёба' && f1upd.data.chatIds[0] === chatId, JSON.stringify(f1upd.data))

  const list = await api('GET', '/api/folders', null, tokenA)
  check('list folders', list.data.length === 1 && list.data[0].id === f1.data.id, JSON.stringify(list.data))

  const foreignFolder = await api('PATCH', `/api/folders/${f1.data.id}`, { name: 'взлом' }, tokenB)
  check('foreign folder update 404', foreignFolder.status === 404, String(foreignFolder.status))

  const delForeign = await api('DELETE', `/api/folders/${f1.data.id}`, null, tokenB)
  check('foreign folder delete 404', delForeign.status === 404, String(delForeign.status))

  // лимит папок: одна папка (f1) уже есть, значит создать ещё можно 19, двадцатая — отказ
  const many = []
  for (let i = 0; i < 20; i++) many.push(await api('POST', '/api/folders', { name: 'F' + i }, tokenA))
  const created = many.filter(r => r.status === 201).length
  check('folder limit 20', created === 19 && many[19].status === 400, `created=${created} last=${many[19].status}`)

  const del = await api('DELETE', `/api/folders/${f1.data.id}`, null, tokenA)
  check('delete folder', del.status === 200, JSON.stringify(del.data))
  const afterDel = await api('GET', '/api/folders', null, tokenA)
  check('folder removed', !afterDel.data.some(f => f.id === f1.data.id), JSON.stringify(afterDel.data.length))
  check('positions compacted', afterDel.data.every((f, i) => f.position === i), JSON.stringify(afterDel.data.map(f => f.position)))

  // заблокированное расширение не должно оставаться в имени скачивания
  await api('POST', `/api/chats/${chatId}/messages`, { text: '', attachments: [doc.data.url], type: 'file', media: { kind: 'file', files: [{ url: doc.data.url, name: 'evil.exe', size: 1, mime: 'application/octet-stream' }] } }, tokenA)
  const hist = await api('GET', `/api/chats/${chatId}/messages?limit=5`, null, tokenA)
  const blockedFile = (hist.data || []).flatMap(m => (m.media && m.media.files) || []).find(f => String(f.name || '').endsWith('.bin'))
  check('blocked extension stripped from download name', !!blockedFile && blockedFile.name === 'evil.bin', JSON.stringify(blockedFile))

  report()
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
