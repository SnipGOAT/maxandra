/**
 * SSR-смоук новых экранов: собирается vite-ом в Node-бандл и рендерит страницы в строку.
 * Ловит ошибки рендера (недостающие ключи i18n, обращения к undefined и т.п.).
 * Запуск: npm run ssr:smoke
 */
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import React from 'react'
import { I18nProvider, dict, translate } from './src/i18n/index'
import { attachmentKind, mediaPreviewKey } from './src/lib/media'
import { useChatStore } from './src/store/useChatStore'
import ChatsPage, { previewParts, folderMatches } from './src/pages/ChatsPage'
import ChatPage from './src/pages/ChatPage'
import { FolderModal } from './src/components/chat/FolderModal'
import { VoiceRecorderModal } from './src/components/chat/VoiceRecorderModal'
import { ImageLightbox } from './src/components/chat/ImageAttachment'
import { FileAttachment } from './src/components/chat/FileAttachment'
import { VoiceMessageBubble } from './src/components/chat/VoiceMessageBubble'
import { VoicePreview } from './src/components/chat/VoicePreview'
import { Waveform } from './src/components/chat/Waveform'
import { useVoiceRecorder } from './src/hooks/useVoiceRecorder'

declare const process: any

const localStorage = {
  store: new Map<string, string>(),
  getItem(k: string) { return this.store.has(k) ? this.store.get(k)! : null },
  setItem(k: string, v: string) { this.store.set(k, String(v)) },
  removeItem(k: string) { this.store.delete(k) },
}
;(globalThis as any).localStorage = localStorage

// Node не имеет FileReader — минимальная заглушка для проверки fileToDataUrl
if (typeof (globalThis as any).FileReader === 'undefined') {
  ;(globalThis as any).FileReader = class {
    result: string | null = null
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    readAsDataURL(blob: any) {
      blob.arrayBuffer().then((buf: ArrayBuffer) => {
        this.result = `data:${blob.type};base64,${Buffer.from(buf).toString('base64')}`
        this.onload?.()
      }).catch(() => this.onerror?.())
    }
  }
}

let failures = 0
const check = (name: string, fn: () => string, minLength = 20) => {
  try {
    const html = fn()
    if (!html || html.length < minLength) throw new Error('empty render')
    if (/undefined|NaN|\[object Object\]/.test(html)) console.log(`WARN ${name}: suspicious output`)
    console.log(`PASS ${name} (${html.length} chars)`)
  } catch (e: any) {
    failures++
    console.log(`FAIL ${name} :: ${e?.message}`)
  }
}

const chats: any[] = [
  { id: '11111111-1111-4111-8111-111111111111', type: 'private', title: 'Личный', lastMessageAt: '2026-10-11T05:00:00.000Z', lastMessageText: 'привет', lastMessageType: 'text', unreadCount: 3 },
  { id: '22222222-2222-4222-8222-222222222222', type: 'group', title: 'Группа', lastMessageAt: '2026-10-10T05:00:00.000Z', lastMessageType: 'voice', unreadCount: 0 },
  { id: '33333333-3333-4333-8333-333333333333', type: 'saved', lastMessageAt: '2026-10-09T05:00:00.000Z', lastMessageType: 'image' },
  { id: '44444444-4444-4444-8444-444444444444', type: 'private', title: 'Файлы', lastMessageAt: '2026-10-08T05:00:00.000Z', lastMessageType: 'file', lastMessageText: 'Отчёт.pdf' },
]
const messages: any[] = [
  { id: 'm1', chatId: 'c1', senderId: 'me', text: 'Привет!', status: 'read', type: 'text', createdAt: '2026-10-11T04:00:00.000Z' },
  { id: 'm2', chatId: 'c1', senderId: 'other', text: '', status: 'sent', type: 'voice', createdAt: '2026-10-11T04:05:00.000Z', media: { kind: 'voice', voice: { voiceUrl: '/api/media/a.weba', duration: 12.5, waveform: [0.2, 0.8, 1], size: 4200, mime: 'audio/webm' } } },
  { id: 'm3', chatId: 'c1', senderId: 'me', text: 'вот фото', status: 'read', type: 'image', createdAt: '2026-10-11T04:06:00.000Z', media: { kind: 'image', files: [{ url: '/api/media/p.png', name: 'p.png', size: 100, mime: 'image/png' }] } },
  { id: 'm4', chatId: 'c1', senderId: 'other', text: '', status: 'sent', type: 'file', createdAt: '2026-10-11T04:07:00.000Z', media: { kind: 'file', files: [{ url: '/api/media/d.bin', name: 'notes.bin', size: 2048, mime: 'application/octet-stream' }] } },
  { id: 'm5', chatId: 'c1', senderId: 'me', text: '', status: 'sent', type: 'video', createdAt: '2026-10-11T04:08:00.000Z', media: { videoUrl: '/api/media/v.mp4', duration: 12.5, size: 1000, mime: 'video/mp4' } },
  { id: 'm6', chatId: 'c1', senderId: 'other', text: 'вчерашнее', status: 'read', type: 'text', createdAt: '2026-10-09T04:00:00.000Z' },
]

const folders: any[] = [
  { id: 'f1', name: 'Работа', color: '#8b5cf6', chatIds: [chats[0].id], types: [], position: 0 },
  { id: 'f2', name: 'Группы', color: '#10b981', chatIds: [], types: ['group'], position: 1 },
]

useChatStore.setState({
  chats,
  loadingChats: false,
  loaded: true,
  messages,
  activeChatId: 'c1',
  members: { c1: [{ id: 'other', nickname: 'Ольга' }, { id: 'me', nickname: 'Я' }] },
  typingUsers: { c1: 'Ольга' },
} as any)
;(globalThis as any).fetch = () => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('[]'), json: () => Promise.resolve([]) })

const wrap = (path: string, element: React.ReactNode) => (
  <I18nProvider>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={path} element={element} />
      </Routes>
    </MemoryRouter>
  </I18nProvider>
)

for (const lang of ['ru', 'en']) {
  localStorage.setItem('maxandra.lang', lang)
  check(`ChatsPage [${lang}]`, () => renderToString(wrap('/chats', <ChatsPage />)))
  check(`ChatPage [${lang}]`, () => renderToString(wrap('/chats/c1', <ChatPage />)))
}

// --- маршрутизация вложений: фото-ветка только для decodable-форматов ---
const file = (name: string, type: string): File => {
  const f: any = new Blob(['x'], { type })
  f.name = name
  return f as File
}
const routingCases: [string, File, string][] = [
  ['png by ext', file('a.png', ''), 'image'],
  ['jpeg by ext', file('a.jpg', ''), 'image'],
  ['gif by ext', file('a.gif', ''), 'image'],
  ['webp by ext', file('a.webp', ''), 'image'],
  ['avif by ext', file('a.avif', ''), 'image'],
  ['png by type', file('a.png', 'image/png'), 'image'],
  ['jpeg by type', file('a.jpg', 'image/jpeg'), 'image'],
  ['tiff by ext -> doc', file('a.tiff', ''), 'doc'],
  ['tiff by type -> doc', file('a.tiff', 'image/tiff'), 'doc'],
  ['bmp by type -> doc', file('a.bmp', 'image/x-ms-bmp'), 'doc'],
  ['heic by type -> doc', file('a.heic', 'image/heic'), 'doc'],
  ['ico by type -> doc', file('a.ico', 'image/x-icon'), 'doc'],
  ['mp4 by ext', file('a.mp4', ''), 'video'],
  ['mov by type', file('a.mov', 'video/quicktime'), 'video'],
  ['mkv by type', file('a.mkv', 'video/x-matroska'), 'video'],
  ['mp4 by type', file('a.mp4', 'video/mp4'), 'video'],
  ['pdf by type', file('a.pdf', 'application/pdf'), 'doc'],
  ['unknown ext', file('a.xyz', 'application/octet-stream'), 'doc'],
  ['uppercase PNG', file('A.PNG', ''), 'image'],
]
for (const [label, f, expected] of routingCases) {
  check(`attachmentKind ${label}`, () => {
    const got = attachmentKind(f)
    if (got !== expected) throw new Error(`expected ${expected}, got ${got}`)
    return `routing ok (${expected})`
  }, 5)
}

// --- маппинг кодов подписей вложений (механизм превью чата) ---
const previewCases: [any, string | null][] = [
  [{ lastMessageType: 'video' }, 'videoMessage'],
  [{ lastMessageType: 'voice' }, 'voiceMessage'],
  [{ lastMessageType: 'image' }, 'photo'],
  [{ lastMessageType: 'file' }, 'file'],
  [{ lastMessageType: 'text' }, null],
  [{}, null],
]
for (const [chat, expected] of previewCases) {
  const got = mediaPreviewKey(chat.lastMessageType || 'text')
  check(`mediaPreviewKey ${chat.lastMessageType || 'none'}`, () => {
    if (got !== expected) throw new Error(`expected ${expected}, got ${got}`)
    return `preview key ok (${expected})`
  }, 5)
}
// каждый код подписи переводится в обоих языках
for (const key of ['videoMessage', 'voiceMessage', 'photo', 'file']) {
  for (const lang of ['ru', 'en']) {
    check(`translate ${key} [${lang}]`, () => {
      const text = translate(lang, key as any)
      if (!text || text === key) throw new Error('untranslated')
      return text
    }, 3)
  }
}

// --- решение о превью чата (подпись автора vs метка вложения vs текст) ---
const previewDecisionCases: [any, string, string][] = [
  // новая строка: метка + подпись автора → показываем подпись, даже если она похожа на метку
  [{ lastMessageType: 'file', lastMessageLabel: 'file', lastMessageDetail: 'Отчёт.pdf', lastMessageIsService: false, lastMessageText: 'Файл · договор.pdf' }, 'caption', 'Файл · договор.pdf'],
  [{ lastMessageType: 'image', lastMessageLabel: 'photo', lastMessageIsService: false, lastMessageText: 'Фото с котика' }, 'caption', 'Фото с котика'],
  // новая строка без подписи → метка + деталь
  [{ lastMessageType: 'file', lastMessageLabel: 'file', lastMessageDetail: 'Отчёт.pdf', lastMessageIsService: true, lastMessageText: 'Файл · Отчёт.pdf' }, 'label', ''],
  [{ lastMessageType: 'image', lastMessageLabel: 'photo', lastMessageIsService: true, lastMessageText: 'Фото' }, 'label', ''],
  // легаси-строка без флага и метки: русская служебная подпись → метка
  [{ lastMessageType: 'video', lastMessageText: '[videomessage]' }, 'label', ''],
  [{ lastMessageType: 'voice', lastMessageText: 'Голосовое сообщение' }, 'label', ''],
  // легаси-строка с настоящей подписью → подпись
  [{ lastMessageType: 'video', lastMessageText: 'Мой клип' }, 'caption', 'Мой клип'],
  // обычный текст: kind='caption' без иконки (рендер добавляет иконку только для медиа)
  [{ lastMessageType: 'text', lastMessageText: 'привет' }, 'caption', 'привет'],
  [{ lastMessageType: 'text', lastMessageText: '' }, 'text', ''],
]
for (const [chat, kind, text] of previewDecisionCases) {
  check(`previewParts ${kind} ${JSON.stringify(chat.lastMessageText)}`, () => {
    const got = previewParts(chat)
    if (got.kind !== kind || (text && got.text !== text)) throw new Error(`expected ${kind}/${text}, got ${got.kind}/${got.text}`)
    if (kind === 'label' && !got.labelKey) throw new Error('missing labelKey')
    if (kind === 'label' && chat.lastMessageDetail && got.detail !== ` · ${chat.lastMessageDetail}`) throw new Error(`detail lost: ${got.detail}`)
    return `preview ok (${kind})`
  }, 5)
}

// --- fileToDataUrl: ранний выход, если тип уже правильный ---
async function dataUrlChecks() {
  const { fileToDataUrl } = await import('./src/lib/video')
  // Blob с типом video/mp4 и данными, начинающимися как валидный data URL
  const blob = new Blob([new Uint8Array(16)], { type: 'video/mp4' })
  const url = await fileToDataUrl(blob, 'video/mp4')
  check('fileToDataUrl keeps correct mime', () => {
    if (!url.startsWith('data:video/mp4;base64,')) throw new Error('wrong mime: ' + url.slice(0, 40))
    return 'mime ok'
  }, 5)
  const forced = await fileToDataUrl(blob, 'video/quicktime')
  check('fileToDataUrl forces different mime', () => {
    if (!forced.startsWith('data:video/quicktime;base64,')) throw new Error('mime not replaced')
    return 'replace ok'
  }, 5)
}

// --- логика папок ---
const folder = { id: 'f', name: 'F', color: '#5b8cff', chatIds: ['c1'], types: ['group'] as any[], position: 0 }
const folderCases: [any, boolean][] = [
  [{ id: 'c1', type: 'private' }, true],
  [{ id: 'c2', type: 'group' }, true],
  [{ id: 'c3', type: 'saved' }, false],
]
for (const [chat, expected] of folderCases) {
  check(`folderMatches ${chat.id}`, () => {
    const got = folderMatches(folder, chat)
    if (got !== expected) throw new Error(`expected ${expected}, got ${got}`)
    return `folder ok`
  }, 5)
}

// панели и медиа-компоненты
check('FolderModal create', () => renderToString(wrap('/chats', <FolderModal folder={null} chats={chats} onClose={() => {}} onSave={() => {}} />)))
check('FolderModal edit', () => renderToString(wrap('/chats', <FolderModal folder={folders[0] as any} chats={chats} onClose={() => {}} onSave={() => {}} onDelete={() => {}} />)))
check('VoiceRecorderModal idle', () => renderToString(wrap('/chats/c1', <VoiceRecorderModal open onClose={() => {}} onSend={() => {}} />)))
check('VoiceMessageBubble', () => renderToString(wrap('/chats/c1', <VoiceMessageBubble voice={{ voiceUrl: '/api/media/a.weba', duration: 12.5, waveform: [0.2, 0.8, 1], size: 4200, mime: 'audio/webm' }} out meta={<span>✓</span>} />)))
check('FileAttachment', () => renderToString(wrap('/chats/c1', <FileAttachment files={[{ url: '/api/media/d.bin', name: 'notes.bin', size: 2048, mime: 'application/octet-stream' }]} />)))
check('ImageLightbox', () => renderToString(wrap('/chats/c1', <ImageLightbox images={[{ url: '/api/media/p.png', name: 'p.png', size: 10, mime: 'image/png' }]} index={0} onClose={() => {}} onIndex={() => {}} />)))
// предпросмотр записи: элемент <audio> с src обязан присутствовать, иначе play — no-op
const fakeClip: any = { blob: new Blob([new Uint8Array(8)], { type: 'audio/webm' }), url: '/api/media/rec.weba', mime: 'audio/webm', duration: 12.5, waveform: [0.2, 0.8, 1], size: 4200 }
const previewHtml = renderToString(wrap('/chats/c1', <VoicePreview clip={fakeClip} />))
check('VoicePreview has audio element', () => {
  if (!/<audio[^>]+src="\/api\/media\/rec.weba"/.test(previewHtml)) throw new Error('missing <audio> in preview: playback would be inert')
  return `preview ok (${previewHtml.length})`
}, 10)
check('VoicePreview has play button', () => {
  if (!/voice-play/.test(previewHtml)) throw new Error('missing play button')
  return 'play ok'
}, 5)

check('Waveform empty', () => renderToString(<Waveform waveform={[]} />), 10)
check('useVoiceRecorder hook', () => {
  if (typeof useVoiceRecorder !== 'function') throw new Error('hook missing')
  return 'hook ok'
}, 5)

// проверки ключей i18n: любой ключ из dict.ru должен быть переведён и в en
const ruKeys = Object.keys(dict.ru)
const enKeys = new Set(Object.keys(dict.en))
const missing = ruKeys.filter(k => !enKeys.has(k) || !(dict.en as any)[k])
check('i18n parity', () => {
  if (missing.length) throw new Error(`missing en keys: ${missing.join(', ')}`)
  return `i18n ok (${ruKeys.length} keys)`
}, 5)

void dataUrlChecks().then(() => {
  console.log(failures ? `\n${failures} failures` : '\nall renders ok')
  process.exit(failures ? 1 : 0)
})
