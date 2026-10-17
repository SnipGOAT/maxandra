var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { jsx, jsxs, Fragment } from "react/jsx-runtime";
import { renderToString } from "react-dom/server";
import { useNavigate, useParams, MemoryRouter, Routes, Route } from "react-router-dom";
import { createContext, useState, useEffect, useContext, forwardRef, useMemo, useCallback, useId, useRef } from "react";
import { create } from "zustand";
import { MorphIcon } from "morphicons/react";
import { useLottie } from "lottie-react";
import { devtools, persist } from "zustand/middleware";
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_AUDIO_BYTES = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_FILES_PER_MESSAGE = 10;
const MAX_VOICE_SECONDS = 3600;
const MAX_MEDIA_DURATION_SECONDS = 12 * 3600;
const VIDEO_EXT = /\.(mp4|webm|mov|mkv|avi|m4v|3gp|3g2|m2ts|mpg|mpe?g?|wmv|asf|flv|vob|divx|ogv|rm|rmvb)$/i;
const IMAGE_MIME_BY_EXT = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif"
};
function imageMimeForExt(name) {
  const ext = String(name || "").split(".").pop()?.toLowerCase() || "";
  return IMAGE_MIME_BY_EXT[ext];
}
function attachmentKind(file2) {
  const name = file2.name || "";
  if (imageMimeForExt(name)) return "image";
  if (VIDEO_EXT.test(name)) return "video";
  const type = file2.type || "";
  const subtype = type.split("/")[1] || "";
  if (type.startsWith("image/")) return IMAGE_MIME_BY_EXT[subtype] ? "image" : "doc";
  if (type.startsWith("video/")) return "video";
  return "doc";
}
function formatFileSize(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} Б`;
  const units = ["КБ", "МБ", "ГБ"];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
function fileExt(name) {
  const ext = String(name || "").split(".").pop() || "";
  return /^[a-z0-9]{1,8}$/i.test(ext) ? ext.toLowerCase() : "";
}
function isImageUrl(url) {
  return /\.(png|jpe?g|gif|webp|avif|bmp|heic|ico)(\?|$)/i.test(url);
}
function isImageMedia(f) {
  return (f.mime || "").startsWith("image/") || isImageUrl(f.url);
}
function voiceOf(m) {
  if (m.type !== "voice") return null;
  const media = m.media;
  if (!media || typeof media !== "object") return null;
  if ("kind" in media && media.kind === "voice") return media.voice;
  const legacy = media;
  return legacy.voice || null;
}
function filesOf(m) {
  if (m.type !== "file" && m.type !== "image") return [];
  const media = m.media;
  if (!media || typeof media !== "object") return [];
  if ("kind" in media && (media.kind === "image" || media.kind === "file")) return media.files;
  const legacy = media;
  return Array.isArray(legacy.files) ? legacy.files : [];
}
function videoOf(m) {
  if (m.type !== "video") return null;
  const media = m.media;
  if (!media || typeof media !== "object") return null;
  if ("videoUrl" in media) return media;
  const legacy = media;
  return legacy.video || null;
}
function mediaPreviewKey(type) {
  if (type === "video") return "videoMessage";
  if (type === "voice") return "voiceMessage";
  if (type === "image") return "photo";
  if (type === "file") return "file";
  return null;
}
function mediaPreviewParts(m) {
  if (m.type === "video") return { label: "videoMessage" };
  if (m.type === "voice") return { label: "voiceMessage" };
  const files = filesOf(m);
  if (m.type === "image") return files.length > 1 ? { label: "photo", detail: String(files.length) } : { label: "photo" };
  if (m.type === "file") return files[0]?.name ? { label: "file", detail: files[0].name.slice(0, 200) } : { label: "file" };
  return null;
}
function resampleWaveform(values, bars, floor = 0.06) {
  if (!values.length) return new Array(bars).fill(0.08);
  const step = values.length / bars;
  const out = [];
  for (let i = 0; i < bars; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let peak = 0;
    for (let j = from; j < to && j < values.length; j++) peak = Math.max(peak, values[j]);
    out.push(Math.max(floor, Math.min(1, peak)));
  }
  return out;
}
function normalizeWaveform(levels, bars = 48) {
  return resampleWaveform(levels, bars);
}
const MB = (bytes) => `${Math.round(bytes / 1024 / 1024)} МБ`;
const dict = {
  ru: {
    appName: "MAXandra",
    login: "Вход",
    register: "Регистрация",
    nav: "Навигация",
    username: "Логин",
    loginOrEmail: "Логин или email",
    password: "Пароль",
    confirmPassword: "Подтвердите пароль",
    nickname: "Имя",
    email: "Email",
    loginBtn: "Войти",
    registerBtn: "Создать аккаунт",
    noAccount: "Нет аккаунта?",
    haveAccount: "Уже есть аккаунт?",
    loginRequired: "Введите логин и пароль",
    invalidCredentials: "Неверный логин или пароль",
    loginTaken: "Этот логин уже занят",
    emailTaken: "Этот email уже занят",
    twoFactor: "Двухфакторная аутентификация",
    rememberMe: "Запомнить меня",
    rememberMeHint: "Оставаться в системе на этом устройстве",
    rememberMeOff: "Сессия сохранится только до закрытия приложения",
    connecting: "Подключаемся",
    twoFactorCode: "Код из приложения",
    verify: "Подтвердить",
    twoFactorEnabled: "2FA включена",
    twoFactorDisabled: "2FA отключена",
    twoFactorSetup: "Настройка 2FA",
    twoFactorScan: "Отсканируйте QR-код в приложении-аутентификаторе (Google Authenticator, Authy, 1Password) и введите 6-значный код.",
    twoFactorEnable: "Включить 2FA",
    twoFactorEnableOfferTitle: "Включить двухфакторную аутентификацию?",
    twoFactorEnableOfferText: "Это защитит ваш аккаунт даже при краже пароля. Можно включить позже в настройках.",
    twoFactorSkip: "Пропустить",
    twoFactorInvalid: "Неверный код",
    twoFactorDisable2fa: "Отключить 2FA",
    twoFactorExpired: "Срок действия сессии истёк, войдите снова",
    recoveryTitle: "Сброс 2FA",
    recoveryText: "Введите email аккаунта. Мы отправим ссылку для отключения двухфакторной аутентификации (действительна 15 минут).",
    recoveryForget: "Забыли код?",
    recoverySent: "Если аккаунт с таким email существует, письмо отправлено",
    resetDone: "2FA отключена. Теперь вы можете войти без кода.",
    resetInvalid: "Ссылка недействительна или истекла",
    copySecret: "Скопировать ключ",
    copied: "Скопировано",
    chats: "Чаты",
    contacts: "Контакты",
    settings: "Настройки",
    profile: "Профиль",
    saved: "Избранное",
    allChats: "Все чаты",
    personal: "Личные",
    groups: "Группы",
    folders: "Папки",
    folderEmpty: "В этой папке пока нет чатов",
    newFolder: "Новая папка",
    editFolder: "Изменить папку",
    deleteFolder: "Удалить папку",
    folderName: "Название папки",
    folderNameRequired: "Введите название папки",
    folderColor: "Цвет папки",
    folderAutoTypes: "Добавлять автоматически",
    folderChats: "Чаты в папке",
    newChat: "Новый чат",
    searchUser: "Поиск пользователя",
    searchPlaceholder: "Логин или имя…",
    userNotFound: "Пользователь не найден",
    noChats: "Пока нет чатов",
    noMessages: "Нет сообщений — напишите первым!",
    messagePlaceholder: "Сообщение…",
    send: "Отправить",
    typing: "печатает…",
    online: "в сети",
    offline: "не в сети",
    deleteForMe: "Удалить для меня",
    deleteForAll: "Удалить для всех",
    editMessage: "Редактировать",
    reply: "Ответить",
    addToSaved: "В избранное",
    savedChatForbidden: "Избранное нельзя удалить",
    savedDesc: "Храните здесь заметки и важные сообщения",
    addContact: "Добавить в контакты",
    removeContact: "Удалить из контактов",
    contactExists: "Контакт уже добавлен",
    noContacts: "Контактов пока нет",
    settingsProfile: "Профиль",
    settingsSecurity: "Безопасность",
    settingsNotifications: "Уведомления",
    settingsTheme: "Тема",
    settingsLanguage: "Язык",
    settingsLogout: "Выйти из аккаунта",
    settingsPrivacy: "Приватность",
    settingsDataStorage: "Данные и хранилище",
    settingsChat: "Чаты",
    settingsSessions: "Активные сессии",
    settingsHelp: "Помощь и связь",
    settingsDnd: "Не беспокоить",
    settingsDndDesc: "Отключить push-уведомления о новых сообщениях",
    chatsArchived: "Архив",
    chatsActive: "Активные",
    archiveChat: "Архивировать",
    unarchiveChat: "Разархивировать",
    helpTitle: "Помощь и обратная связь",
    helpWriteUs: "Написать в поддержку",
    helpFaqTitle: "Частые вопросы",
    faqHowDeleteAccount: "Как удалить аккаунт?",
    faqHowDeleteAccountA: "В настройках профиля есть пункт «Удалить аккаунт». Это безвозвратно удаляет ваши данные.",
    faqHowExport: "Есть ли экспорт истории?",
    faqHowExportA: "Экспорт чата в JSON/TXT скоро появится в настройках.",
    faqCalls: "Почему не connects вызов?",
    faqCallsA: "Проверьте доступ к микрофону и камере в настройках браузера.",
    helpApp: "Приложение",
    helpMailIntro: "Мы ответим на указанный адрес в ближайшее время.",
    helpOpenMail: "Открыть почту",
    settingsGlass: "Эффект жидкого стекла",
    settingsGlassDesc: "Прозрачность и размытие панелей (macOS Liquid Glass)",
    privacyLastSeen: "Кто видит статус в сети",
    privacyProfilePhoto: "Кто видит фото профиля",
    privacyPhoneNumber: "Кто видит номер телефона",
    privacyMessages: "Кто может писать в личные сообщения",
    privacyGroups: "Кто может добавить вас в группы",
    privacyCalls: "Кто может звонить вам",
    privacyLinkPreviews: "Предпросмотр ссылок",
    privacyDeleteAccount: "Удалить аккаунт",
    dataAutoDownload: "Автозагрузка медиа",
    dataClearCache: "Очистить кэш",
    dataCacheSize: "Размер кэша",
    dataSaveToGallery: "Сохранять фото/видео",
    chatEnterToSend: "Enter — отправить",
    chatShiftEnter: "Shift+Enter — новая строка",
    chatSendOnEnter: "Отправлять по Enter",
    chatShowTyping: "Показывать, что вы печатаете",
    chatChatBackground: "Фон чатов",
    chatFontSize: "Размер шрифта",
    sessionsTitle: "Активные сессии",
    sessionsCurrent: "Текущая сессия",
    sessionsRevoke: "Завершить",
    sessionsRevokeAll: "Все сессии",
    sessionsUserAgent: "Устройство",
    sessionsIp: "IP",
    sessionsLastActive: "Последняя активность",
    contactsSync: "Синхронизация контактов",
    contactsPhoneSync: "Импортировать телефонные контакты",
    contactsPhoneDenied: "Разрешите доступ к контактам в настройках",
    burgerSaved: "Избранное",
    burgerLanguage: "Язык",
    systemDetected: "Система",
    systemWeb: "Web",
    systemAndroid: "Android",
    systemIos: "iOS",
    systemMacos: "macOS",
    systemWindows: "Windows",
    systemLinux: "Linux",
    themeDark: "Тёмная",
    themeLight: "Светлая",
    themeViolet: "Аметист",
    themeMint: "Мята",
    themeAmber: "Закат",
    themeSystem: "Системная",
    enablePush: "Включить уведомления",
    disablePush: "Отключить уведомления",
    pushEnabled: "Уведомления включены",
    pushBlocked: "Уведомления заблокины браузером",
    myProfile: "Мой профиль",
    status: "Статус",
    statusPlaceholder: "Расскажите о себе",
    birthDate: "Дата рождения",
    save: "Сохранить",
    savedProfile: "Профиль сохранён",
    uploadPhoto: "Загрузить фото",
    changePassword: "Сменить пароль",
    currentPassword: "Текущий пароль",
    newPassword: "Новый пароль",
    passwordChanged: "Пароль изменён",
    loadMore: "Загрузить ещё",
    creating: "Создание…",
    error: "Ошибка",
    retry: "Повторить",
    emailResend: "Отправить письмо повторно",
    makeGroup: "Создать группу",
    groupName: "Название группы",
    members: "Участники",
    addMember: "Добавить участника",
    leave: "Выйти",
    leftChat: "Вы вышли из чата",
    cancel: "Отмена",
    deleteMessage: "Удалить сообщение",
    edited: "изменено",
    you: "Вы",
    dmWith: "Диалог с",
    openChat: "Открыть чат",
    loginImmutable: "Логин неизменяем",
    videoMessage: "Видеосообщение",
    voiceMessage: "Голосовое сообщение",
    recordVideo: "Записать видеосообщение",
    recordHint: "До 1 минуты — нажмите, чтобы начать",
    recordLeft: "осталось",
    stopRecording: "Остановить запись",
    retake: "Записать заново",
    mute: "Выключить микрофон",
    unmute: "Включить микрофон",
    flipCamera: "Перевернуть камеру",
    cameraStarting: "Включаем камеру…",
    cameraDenied: "Доступ к камере запрещён — разрешите его в настройках браузера",
    cameraNotFound: "Камера или микрофон не найдены",
    cameraBusy: "Камера занята другим приложением",
    recorderUnsupported: "Браузер не поддерживает запись видео",
    recorderFailed: "Не удалось записать видео, попробуйте снова",
    sending: "Отправляем…",
    sendFailed: "Не удалось отправить сообщение",
    videoSending: "Отправляем видеосообщение…",
    videoFailed: "Видео не загрузилось",
    seek: "Перемотка",
    play: "Воспроизвести",
    pause: "Пауза",
    expandVideo: "Открыть на весь экран",
    videoUnavailable: "Видео недоступно",
    back: "Назад",
    preview: "Предпросмотр",
    recordAnyLength: "Запись любой длины",
    tapToRecord: "Нажмите, чтобы записать",
    recordVoice: "Записать голосовое сообщение",
    discard: "Отклонить",
    micDenied: "Доступ к микрофону запрещён — разрешите его в настройках браузера",
    micNotFound: "Микрофон не найден",
    micBusy: "Микрофон занят другим приложением",
    audioUnavailable: "Аудио недоступно",
    attachFile: "Прикрепить файл",
    uploadingFile: "Загружаем файл…",
    fileTooLarge: `Файл слишком большой (макс ${MB(MAX_FILE_BYTES)})`,
    imageTooLarge: `Фото слишком большое (макс ${MB(MAX_IMAGE_BYTES)})`,
    audioTooLarge: `Запись слишком длинная (макс ${MB(MAX_AUDIO_BYTES)})`,
    uploadFailed: "Не удалось загрузить файл",
    file: "Файл",
    photo: "Фото",
    openPhoto: "Открыть фото",
    download: "Скачать",
    prev: "Предыдущее",
    next: "Следующее",
    callAudio: "Аудиозвонок",
    callVideo: "Видеозвонок",
    callIncoming: "Входящий вызов",
    callOutgoing: "Исходящий вызов",
    callActive: "Звонок",
    callEnd: "Завершить звонок",
    callAccept: "Принять",
    callReject: "Отклонить",
    callMic: "Микрофон",
    callCamera: "Камера",
    callSpeaker: "Динамик",
    callEnded: "Звонок завершён",
    callFailed: "Звонок не удался",
    callNoAnswer: "Абонент не отвечает",
    callBusy: "Абонент занят",
    callPermissionDenied: "Доступ к микрофону или камере запрещён",
    callConnecting: "Соединение…",
    callConnected: "Соединено",
    replyTo: "Ответ на",
    replyCancel: "Отменить ответ",
    reaction: "Реакция",
    forwardedFrom: "Переслано от",
    secretExpirePrompt: "Через сколько удалить сообщение? (час/день/неделя)",
    forwardToLogin: "Введите логин собеседника для пересылки",
    setExpire: "Таймер самоликвидации",
    clearExpire: "Снять таймер",
    exportChat: "Экспорт чата",
    speaking: "Говорит",
    settingsSound: "Звуковые уведомления",
    soundNotifications: "Звук уведомлений",
    soundNotificationsDesc: "Проигрывать звук при входящем сообщении",
    soundMelody: "Мелодия",
    soundDefault: "По умолчанию",
    soundDing: "Ding",
    soundChime: "Chime",
    settingsWallpaper: "Обои чата",
    chatWallpaper: "Фон чата",
    wallpaperSet: "Задано",
    wallpaperDefault: "По умолчанию",
    wallpaperRemove: "Убрать фон",
    settingsAccentColor: "Акцентный цвет",
    settingsThemeSchedule: "Тема по расписанию",
    themeScheduleEnabled: "Автосмена темы",
    themeScheduleDesc: "Переключать тёмную/светлую тему по времени",
    themeScheduleFrom: "С",
    themeScheduleTo: "До",
    settingsLock: "Блокировка приложения",
    lockEnabled: "Включить пин-код",
    lockDesc: "Запрашивать пин-код при открытии приложения",
    lockPin: "Пин-код",
    lockSetPin: "Сначала задайте пин-код",
    lockEnterPin: "Введите пин-код",
    searchMessages: "Поиск по сообщениям…",
    clearSearch: "Очистить поиск",
    noSearchResults: "Ничего не найдено",
    searching: "Идёт поиск…",
    searchResults: "Результаты поиска",
    pinned: "Закреплённые сообщения",
    pinnedBy: "Закреплено",
    unpin: "Открепить",
    pin: "Закрепить",
    schedule: "Отложенная отправка",
    clear: "Очистить",
    autoDelete: "Автоудаление сообщений",
    autoDeleteOff: "Выключено",
    autoDeleteHour: "Через 1 час",
    autoDeleteDay: "Через 24 часа",
    autoDeleteWeek: "Через 7 дней",
    callHistory: "История звонков",
    callMissed: "Пропущен",
    callOngoing: "Идёт",
    callCompleted: "Завершён",
    videoCall: "Видеозвонок",
    audioCall: "Аудиозвонок",
    callGroup: "Групповой звонок",
    noCalls: "Звонков пока нет",
    loading: "Загрузка…",
    emojiPicker: "Эмодзи",
    emojiSearch: "Поиск эмодзи…",
    emojiNoneFound: "Ничего не найдено",
    emojiPreview: "Предпросмотр",
    emojiPickOne: "Выберите эмодзи"
  },
  en: {
    appName: "MAXandra",
    login: "Sign in",
    register: "Sign up",
    nav: "Navigation",
    username: "Username",
    loginOrEmail: "Username or email",
    password: "Password",
    confirmPassword: "Confirm password",
    nickname: "Name",
    email: "Email",
    loginBtn: "Sign in",
    registerBtn: "Create account",
    noAccount: "No account?",
    haveAccount: "Already have an account?",
    loginRequired: "Enter username and password",
    invalidCredentials: "Invalid username or password",
    loginTaken: "This username is taken",
    emailTaken: "This email is taken",
    twoFactor: "Two-factor authentication",
    rememberMe: "Remember me",
    rememberMeHint: "Stay signed in on this device",
    rememberMeOff: "The session will last only until the app is closed",
    connecting: "Connecting",
    twoFactorCode: "Authenticator code",
    verify: "Verify",
    twoFactorEnabled: "2FA enabled",
    twoFactorDisabled: "2FA disabled",
    twoFactorSetup: "Set up 2FA",
    twoFactorScan: "Scan the QR code in your authenticator app (Google Authenticator, Authy, 1Password) and enter the 6-digit code.",
    twoFactorEnable: "Enable 2FA",
    twoFactorEnableOfferTitle: "Enable two-factor authentication?",
    twoFactorEnableOfferText: "It protects your account even if your password is stolen. You can enable it later in settings.",
    twoFactorSkip: "Skip",
    twoFactorInvalid: "Invalid code",
    twoFactorDisable2fa: "Disable 2FA",
    twoFactorExpired: "Session expired, please sign in again",
    recoveryTitle: "Reset 2FA",
    recoveryText: "Enter your account email. We will send a link to disable two-factor authentication (valid for 15 minutes).",
    recoveryForget: "Forgot code?",
    recoverySent: "If an account with this email exists, an email has been sent",
    resetDone: "2FA disabled. You can now sign in without a code.",
    resetInvalid: "The link is invalid or expired",
    copySecret: "Copy secret",
    copied: "Copied",
    chats: "Chats",
    contacts: "Contacts",
    settings: "Settings",
    profile: "Profile",
    saved: "Saved",
    allChats: "All chats",
    personal: "Personal",
    groups: "Groups",
    folders: "Folders",
    folderEmpty: "No chats in this folder yet",
    newFolder: "New folder",
    editFolder: "Edit folder",
    deleteFolder: "Delete folder",
    folderName: "Folder name",
    folderNameRequired: "Enter a folder name",
    folderColor: "Folder color",
    folderAutoTypes: "Add automatically",
    folderChats: "Chats in folder",
    newChat: "New chat",
    searchUser: "Find people",
    searchPlaceholder: "Username or name…",
    userNotFound: "User not found",
    noChats: "No chats yet",
    noMessages: "No messages — say hi first!",
    messagePlaceholder: "Message…",
    send: "Send",
    typing: "typing…",
    online: "online",
    offline: "offline",
    deleteForMe: "Delete for me",
    deleteForAll: "Delete for all",
    editMessage: "Edit",
    reply: "Reply",
    addToSaved: "Add to saved",
    savedChatForbidden: "Saved chat cannot be deleted",
    savedDesc: "Keep notes and important messages here",
    addContact: "Add to contacts",
    removeContact: "Remove from contacts",
    contactExists: "Contact already added",
    noContacts: "No contacts yet",
    settingsProfile: "Profile",
    settingsSecurity: "Security",
    settingsNotifications: "Notifications",
    settingsTheme: "Theme",
    settingsLanguage: "Language",
    settingsLogout: "Sign out",
    settingsPrivacy: "Privacy",
    settingsDataStorage: "Data and Storage",
    settingsChat: "Chat Settings",
    settingsSessions: "Active Sessions",
    settingsHelp: "Help & Feedback",
    settingsDnd: "Do Not Disturb",
    settingsDndDesc: "Disable push notifications for new messages",
    chatsArchived: "Archived",
    chatsActive: "Active",
    archiveChat: "Archive",
    unarchiveChat: "Unarchive",
    helpTitle: "Help & Feedback",
    helpWriteUs: "Write to support",
    helpFaqTitle: "Frequently asked questions",
    faqHowDeleteAccount: "How do I delete my account?",
    faqHowDeleteAccountA: 'In profile settings there is "Delete account". This irreversibly removes your data.',
    faqHowExport: "Is there chat history export?",
    faqHowExportA: "Chat export to JSON/TXT is coming soon to settings.",
    faqCalls: "Why won't the call connect?",
    faqCallsA: "Check microphone and camera access in your browser settings.",
    helpApp: "Application",
    helpMailIntro: "We will reply to the provided address as soon as possible.",
    helpOpenMail: "Open mail",
    settingsGlass: "Liquid Glass effect",
    settingsGlassDesc: "Panel transparency and blur (macOS Liquid Glass)",
    privacyLastSeen: "Last seen",
    privacyProfilePhoto: "Profile photo",
    privacyPhoneNumber: "Phone number",
    privacyMessages: "Who can message you",
    privacyGroups: "Who can add you to groups",
    privacyCalls: "Who can call you",
    privacyLinkPreviews: "Link previews",
    privacyDeleteAccount: "Delete account",
    dataAutoDownload: "Auto-download media",
    dataClearCache: "Clear cache",
    dataCacheSize: "Cache size",
    dataSaveToGallery: "Save to gallery",
    chatEnterToSend: "Enter to send",
    chatShiftEnter: "Shift+Enter for new line",
    chatSendOnEnter: "Send on Enter",
    chatShowTyping: "Show when I'm typing",
    chatChatBackground: "Chat background",
    chatFontSize: "Font size",
    sessionsTitle: "Active Sessions",
    sessionsCurrent: "Current session",
    sessionsRevoke: "Revoke",
    sessionsRevokeAll: "Revoke all",
    sessionsUserAgent: "Device",
    sessionsIp: "IP",
    sessionsLastActive: "Last active",
    contactsSync: "Contact Sync",
    contactsPhoneSync: "Import phone contacts",
    contactsPhoneDenied: "Grant contact access in settings",
    burgerSaved: "Saved",
    burgerLanguage: "Language",
    systemDetected: "Detected system",
    systemWeb: "Web",
    systemAndroid: "Android",
    systemIos: "iOS",
    systemMacos: "macOS",
    systemWindows: "Windows",
    systemLinux: "Linux",
    themeDark: "Dark",
    themeLight: "Light",
    themeViolet: "Violet",
    themeMint: "Mint",
    themeAmber: "Sunset",
    themeSystem: "System",
    enablePush: "Enable notifications",
    disablePush: "Disable notifications",
    pushEnabled: "Notifications enabled",
    pushBlocked: "Notifications blocked by browser",
    myProfile: "My profile",
    status: "Status",
    statusPlaceholder: "Tell about yourself",
    birthDate: "Birth date",
    save: "Save",
    savedProfile: "Profile saved",
    uploadPhoto: "Upload photo",
    changePassword: "Change password",
    currentPassword: "Current password",
    newPassword: "New password",
    passwordChanged: "Password changed",
    loadMore: "Load more",
    creating: "Creating…",
    error: "Error",
    retry: "Retry",
    emailResend: "Resend email",
    makeGroup: "New group",
    groupName: "Group name",
    members: "Members",
    addMember: "Add member",
    leave: "Leave",
    leftChat: "You left the chat",
    cancel: "Cancel",
    deleteMessage: "Delete message",
    edited: "edited",
    you: "You",
    dmWith: "Chat with",
    openChat: "Open chat",
    loginImmutable: "Username cannot be changed",
    videoMessage: "Video message",
    voiceMessage: "Voice message",
    recordVideo: "Record video message",
    recordHint: "Up to 1 minute — tap to start",
    recordLeft: "left",
    stopRecording: "Stop recording",
    retake: "Record again",
    mute: "Mute microphone",
    unmute: "Unmute microphone",
    flipCamera: "Flip camera",
    cameraStarting: "Starting camera…",
    cameraDenied: "Camera access denied — allow it in browser settings",
    cameraNotFound: "Camera or microphone not found",
    cameraBusy: "Camera is used by another app",
    recorderUnsupported: "Your browser does not support video recording",
    recorderFailed: "Recording failed, please try again",
    sending: "Sending…",
    sendFailed: "Message could not be sent",
    videoSending: "Sending video message…",
    videoFailed: "Video failed to load",
    seek: "Seek",
    play: "Play",
    pause: "Pause",
    expandVideo: "Open fullscreen",
    videoUnavailable: "Video unavailable",
    back: "Back",
    preview: "Preview",
    recordAnyLength: "Unlimited length",
    tapToRecord: "Tap to record",
    recordVoice: "Record voice message",
    discard: "Discard",
    micDenied: "Microphone access denied — allow it in browser settings",
    micNotFound: "No microphone found",
    micBusy: "Microphone is used by another app",
    audioUnavailable: "Audio unavailable",
    attachFile: "Attach file",
    uploadingFile: "Uploading file…",
    fileTooLarge: `File is too large (max ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB)`,
    imageTooLarge: `Image is too large (max ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MB)`,
    audioTooLarge: `Recording is too large (max ${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)} MB)`,
    uploadFailed: "Upload failed",
    file: "File",
    photo: "Photo",
    openPhoto: "Open photo",
    download: "Download",
    prev: "Previous",
    next: "Next",
    callAudio: "Audio call",
    callVideo: "Video call",
    callIncoming: "Incoming call",
    callOutgoing: "Outgoing call",
    callActive: "Call",
    callEnd: "End call",
    callAccept: "Accept",
    callReject: "Reject",
    callMic: "Microphone",
    callCamera: "Camera",
    callSpeaker: "Speaker",
    callEnded: "Call ended",
    callFailed: "Call failed",
    callNoAnswer: "No answer",
    callBusy: "User busy",
    callPermissionDenied: "Microphone or camera access denied",
    callConnecting: "Connecting…",
    callConnected: "Connected",
    replyTo: "Replying to",
    replyCancel: "Cancel reply",
    reaction: "Reaction",
    forwardedFrom: "Forwarded from",
    secretExpirePrompt: "Delete message after? (hour/day/week)",
    forwardToLogin: "Enter recipient login to forward",
    setExpire: "Self-destruct timer",
    clearExpire: "Clear timer",
    exportChat: "Export chat",
    speaking: "Speaking",
    settingsSound: "Sound notifications",
    soundNotifications: "Notification sound",
    soundNotificationsDesc: "Play sound on incoming message",
    soundMelody: "Melody",
    soundDefault: "Default",
    soundDing: "Ding",
    soundChime: "Chime",
    settingsWallpaper: "Chat wallpaper",
    chatWallpaper: "Chat background",
    wallpaperSet: "Set",
    wallpaperDefault: "Default",
    wallpaperRemove: "Remove background",
    settingsAccentColor: "Accent color",
    settingsThemeSchedule: "Theme by schedule",
    themeScheduleEnabled: "Auto theme switch",
    themeScheduleDesc: "Switch dark/light theme by time",
    themeScheduleFrom: "From",
    themeScheduleTo: "To",
    settingsLock: "App lock",
    lockEnabled: "Enable PIN lock",
    lockDesc: "Require PIN when opening the app",
    lockPin: "PIN code",
    lockSetPin: "Set PIN first",
    lockEnterPin: "Enter PIN",
    searchMessages: "Search messages…",
    clearSearch: "Clear search",
    noSearchResults: "No results",
    searching: "Searching…",
    searchResults: "Search results",
    pinned: "Pinned messages",
    pinnedBy: "Pinned",
    unpin: "Unpin",
    pin: "Pin",
    schedule: "Schedule sending",
    clear: "Clear",
    autoDelete: "Auto-delete messages",
    autoDeleteOff: "Off",
    autoDeleteHour: "After 1 hour",
    autoDeleteDay: "After 24 hours",
    autoDeleteWeek: "After 7 days",
    callHistory: "Call history",
    callMissed: "Missed",
    callOngoing: "Ongoing",
    callCompleted: "Completed",
    videoCall: "Video call",
    audioCall: "Audio call",
    callGroup: "Group call",
    noCalls: "No calls yet",
    loading: "Loading…",
    emojiPicker: "Emoji",
    emojiSearch: "Search emoji…",
    emojiNoneFound: "Nothing found",
    emojiPreview: "Preview",
    emojiPickOne: "Pick an emoji"
  }
};
const I18nContext = createContext({ lang: "ru", setLang: () => {
}, t: (k) => String(k) });
function translate(lang, key) {
  return dict[lang][key] ?? dict.ru[key] ?? String(key);
}
function I18nProvider({ children }) {
  const [lang, setLangState] = useState(() => localStorage.getItem("maxandra.lang") || "ru");
  const setLang = (l) => {
    setLangState(l);
    localStorage.setItem("maxandra.lang", l);
  };
  const t = (key) => translate(lang, key);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return /* @__PURE__ */ jsx(I18nContext.Provider, { value: { lang, setLang, t }, children });
}
function useI18n() {
  return useContext(I18nContext);
}
const SESSION_KEYS = {
  access: "maxandra.access",
  refresh: "maxandra.refresh",
  user: "maxandra.user",
  remember: "maxandra.remember"
};
function store(scope) {
  try {
    if (typeof window === "undefined") return null;
    const s = scope === "session" ? window.sessionStorage : window.localStorage;
    if (!s || typeof s.getItem !== "function") return null;
    void s.length;
    return s;
  } catch {
    return null;
  }
}
function writable(scope) {
  return store(scope);
}
function read(scope, key) {
  const s = store(scope);
  if (!s) return null;
  try {
    return s.getItem(key);
  } catch {
    return null;
  }
}
function readToken(key) {
  return read("session", key) ?? read("persist", key);
}
function write(scope, key, value) {
  const s = writable(scope);
  if (!s) return;
  try {
    s.setItem(key, value);
  } catch {
  }
}
function drop(scope, key) {
  const s = writable(scope);
  if (!s) return;
  try {
    s.removeItem(key);
  } catch {
  }
}
function readUser(scope) {
  const raw2 = read(scope, SESSION_KEYS.user);
  if (!raw2) return null;
  try {
    const parsed = JSON.parse(raw2);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
function activeScope() {
  return read("session", SESSION_KEYS.access) ? "session" : "persist";
}
function readSession() {
  const access = read("session", SESSION_KEYS.access) ?? read("persist", SESSION_KEYS.access);
  const refresh = read("session", SESSION_KEYS.refresh) ?? read("persist", SESSION_KEYS.refresh);
  if (!access || !refresh) return null;
  const remembered = read("persist", SESSION_KEYS.remember) === "1";
  return { access, refresh, user: readUser(activeScope()), remembered };
}
function saveSession(data, remember) {
  clearSessionTokens();
  const scope = remember ? "persist" : "session";
  write(scope, SESSION_KEYS.access, data.accessToken);
  write(scope, SESSION_KEYS.refresh, data.refreshToken);
  write(scope, SESSION_KEYS.user, JSON.stringify(data.user));
  write("persist", SESSION_KEYS.remember, remember ? "1" : "0");
}
function patchSession(patch) {
  const scope = activeScope();
  if (patch.accessToken !== void 0) write(scope, SESSION_KEYS.access, patch.accessToken);
  if (patch.refreshToken !== void 0) write(scope, SESSION_KEYS.refresh, patch.refreshToken);
  if (patch.user !== void 0) write(scope, SESSION_KEYS.user, JSON.stringify(patch.user));
}
function clearSessionTokens() {
  drop("session", SESSION_KEYS.access);
  drop("session", SESSION_KEYS.refresh);
  drop("session", SESSION_KEYS.user);
  drop("persist", SESSION_KEYS.access);
  drop("persist", SESSION_KEYS.refresh);
  drop("persist", SESSION_KEYS.user);
}
function clearSession() {
  clearSessionTokens();
  drop("persist", SESSION_KEYS.remember);
}
function rememberPreference() {
  return read("persist", SESSION_KEYS.remember) !== "0";
}
const BASE = "/api";
function getAccessToken() {
  return readToken(SESSION_KEYS.access);
}
function getRefreshToken() {
  return readToken(SESSION_KEYS.refresh);
}
function setTokens(access, refresh) {
  patchSession({ accessToken: access, refreshToken: refresh });
}
const sessionExpiredListeners = /* @__PURE__ */ new Set();
function handleSessionExpired() {
  clearSession();
  for (const fn of sessionExpiredListeners) fn();
  if (sessionExpiredListeners.size) {
    return;
  }
  window.location.href = "/login";
}
async function raw(method, path, body, cfg = {}) {
  const token = getAccessToken();
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...token ? { authorization: `Bearer ${token}` } : {}
    },
    body: body !== void 0 && body !== null ? JSON.stringify(body) : void 0
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (res.status === 401 && !cfg.__retried && !path.startsWith("/auth/")) {
    cfg.__retried = true;
    const rt = getRefreshToken();
    if (rt) {
      try {
        const r = await fetch(`${BASE}/auth/refresh`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ refreshToken: rt })
        });
        if (r.ok) {
          const j = await r.json();
          setTokens(j.accessToken, j.refreshToken);
          return raw(method, path, body, cfg);
        }
      } catch {
      }
    }
    handleSessionExpired();
  }
  if (!res.ok) {
    const message = data && typeof data === "object" && data.message || "Request failed";
    throw Object.assign(new Error(String(message)), { response: { status: res.status, data } });
  }
  return { status: res.status, data };
}
const api = { get: (p) => raw("GET", p), post: (p, b) => raw("POST", p, b), patch: (p, b) => raw("PATCH", p, b), delete: (p) => raw("DELETE", p) };
const authApi = {
  register: (dto) => raw("POST", "/auth/register", dto),
  login: (dto) => raw("POST", "/auth/login", dto),
  setup2fa: () => raw("POST", "/auth/2fa/setup"),
  qr: (url) => raw("GET", `/auth/2fa/qr?url=${encodeURIComponent(url)}`),
  enable2fa: (dto) => raw("POST", "/auth/2fa/enable", dto),
  validate2fa: (dto) => raw("POST", "/auth/2fa/validate", dto),
  disable2fa: (code) => raw("POST", "/auth/2fa/disable", { code }),
  recovery: (email) => raw("POST", "/auth/2fa/recovery", { email }),
  reset: (token) => raw("POST", "/auth/2fa/reset", { token }),
  refresh: (refreshToken) => raw("POST", "/auth/refresh", { refreshToken }),
  logout: (refreshToken) => raw("POST", "/auth/logout", { refreshToken }),
  sessions: () => raw("GET", "/auth/sessions"),
  revokeSession: (sessionId) => raw("DELETE", `/auth/sessions/${sessionId}`)
};
const usersApi = {
  me: () => raw("GET", "/users/me"),
  settings: () => raw("GET", "/users/me/settings"),
  updateSettings: (dto) => raw("PATCH", "/users/me/settings", dto),
  updateMe: (dto) => raw("PATCH", "/users/me", dto),
  changePassword: (dto) => raw("PATCH", "/users/me/password", dto),
  search: (q) => raw("GET", `/users/search?q=${encodeURIComponent(q)}`),
  contacts: () => raw("GET", "/users/contacts"),
  addContact: (contactId) => raw("POST", "/users/contacts", { contactId }),
  removeContact: (id) => raw("DELETE", `/users/contacts/${id}`),
  toggleDnd: (dnd) => raw("PATCH", "/users/me/dnd", { dnd })
};
const chatsApi = {
  list: () => raw("GET", "/chats"),
  saved: () => raw("GET", "/chats/saved"),
  detail: (id) => raw("GET", `/chats/${id}`),
  archive: (id) => raw("POST", `/chats/${id}/archive`),
  unarchive: (id) => raw("DELETE", `/chats/${id}/archive`),
  private: (login) => raw("POST", "/chats/private", { login }),
  secret: (memberId) => raw("POST", "/chats/secret", { memberId }),
  group: (memberIds, title) => raw("POST", "/chats/group", { memberIds, title }),
  addMember: (id, userId) => raw("POST", `/chats/${id}/members`, { userId }),
  removeMember: (id, userId) => raw("DELETE", `/chats/${id}/members/${userId}`),
  autoDelete: (id, seconds) => raw("PATCH", `/chats/${id}/autodelete`, { seconds }),
  update: (id, dto) => raw("PATCH", `/chats/${id}`, dto),
  export: (id, format) => raw("GET", `/chats/${id}/export?format=${encodeURIComponent(format)}`)
};
const messagesApi = {
  history: (chatId, limit = 50, before, beforeSeq) => raw("GET", `/chats/${chatId}/messages?limit=${limit}${before ? `&before=${before}` : ""}${beforeSeq !== void 0 && beforeSeq !== null ? `&beforeSeq=${beforeSeq}` : ""}`),
  send: (chatId, text, attachments, type, media, replyToMessageId, scheduledAt, forwardToMessageId, expiresAt) => raw("POST", `/chats/${chatId}/messages`, { text, attachments, type: type || "text", media: media || null, replyToMessageId, forwardToMessageId, scheduledAt, expiresAt }),
  edit: (id, text) => raw("PATCH", `/messages/${id}`, { text }),
  status: (id, status) => raw("PATCH", `/messages/${id}/status`, { status }),
  remove: (id, mode) => raw("DELETE", `/messages/${id}?mode=${mode}`),
  markRead: (chatId) => raw("POST", `/chats/${chatId}/read`, {}),
  search: (chatId, q, limit = 50) => raw("GET", `/chats/${chatId}/messages/search?q=${encodeURIComponent(q)}&limit=${limit}`),
  reaction: (id, emoji) => raw("POST", `/messages/${id}/reaction`, { emoji }),
  unReaction: (id) => raw("DELETE", `/messages/${id}/reaction`),
  expireAt: (id, expiresAt) => raw("POST", `/messages/${id}/expire-at`, { expiresAt }),
  scheduled: () => raw("GET", "/messages/scheduled"),
  cancelScheduled: (id) => raw("DELETE", `/messages/scheduled/${id}`)
};
const pinnedApi = {
  list: (chatId) => raw("GET", `/chats/${chatId}/pinned`),
  pin: (chatId, messageId) => raw("POST", `/chats/${chatId}/pinned/${messageId}`),
  unpin: (chatId, messageId) => raw("DELETE", `/chats/${chatId}/pinned/${messageId}`)
};
const foldersApi = {
  list: () => raw("GET", "/folders"),
  create: (dto) => raw("POST", "/folders", dto),
  update: (id, dto) => raw("PATCH", `/folders/${id}`, dto),
  remove: (id) => raw("DELETE", `/folders/${id}`)
};
const mediaApi = {
  upload: (image) => raw("POST", "/media/upload", { image }),
  uploadAudio: (audio) => raw("POST", "/media/audio", { audio }),
  uploadFile: (file2, name) => raw("POST", "/media/file", { file: file2 })
};
const emojiApi = {
  list: (category) => raw("GET", `/emoji${category ? `?category=${encodeURIComponent(category)}` : ""}`),
  get: (shortcode) => raw("GET", `/emoji/${encodeURIComponent(shortcode)}`),
  lottie: (shortcode) => `/emoji/${encodeURIComponent(shortcode)}/lottie`,
  create: (dto) => raw("POST", "/emoji", dto),
  remove: (shortcode) => raw("DELETE", `/emoji/${encodeURIComponent(shortcode)}`)
};
const useChatStore = create((set, get) => ({
  chats: [],
  activeChatId: null,
  messages: [],
  typingUsers: {},
  onlineUsers: /* @__PURE__ */ new Set(),
  members: {},
  reactions: {},
  loadingChats: false,
  loaded: false,
  loadChats: async () => {
    set({ loadingChats: true });
    try {
      const { data } = await chatsApi.list();
      set({ chats: data, loadingChats: false, loaded: true });
    } catch {
      set({ loadingChats: false });
    }
  },
  setActive: (id) => set({ activeChatId: id, messages: [] }),
  openPrivate: async (login) => {
    const { data } = await chatsApi.private(login);
    set({ activeChatId: data.id, messages: [] });
    await get().loadChats();
    return data.id;
  },
  loadMessages: async (chatId, before, beforeSeq) => {
    const { data } = await messagesApi.history(chatId, 50, before, beforeSeq);
    const sorted = [...data].reverse();
    if (before) {
      const known = new Set(get().messages.map((m) => m.id));
      const fresh = sorted.filter((m) => !known.has(m.id));
      set((s) => ({ messages: [...fresh, ...s.messages] }));
      return fresh;
    }
    set({ messages: sorted });
    return sorted;
  },
  appendMessage: (m) => set((s) => s.messages.some((x) => x.id === m.id) ? s : { messages: [...s.messages, m] }),
  replaceMessage: (m) => set((s) => ({ messages: s.messages.map((x) => x.id === m.id ? m : x) })),
  removeMessage: (id, _mode) => set((s) => ({ messages: s.messages.filter((x) => x.id !== id) })),
  updateChat: (chat) => set((s) => {
    const exists = s.chats.some((c) => c.id === chat.id);
    const chats2 = exists ? s.chats.map((c) => c.id === chat.id ? { ...c, ...chat } : c) : [...s.chats, chat];
    return { chats: chats2.sort((a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime()) };
  }),
  resetUnread: (chatId) => set((s) => ({ chats: s.chats.map((c) => c.id === chatId ? { ...c, unreadCount: 0 } : c) })),
  sendMessage: async (chatId, text) => {
    const { data } = await messagesApi.send(chatId, text);
    if (!get().messages.some((m) => m.id === data.id)) get().appendMessage(data);
    await get().loadChats();
  },
  setTyping: (chatId, userId, nickname) => set((s) => {
    const typingUsers = { ...s.typingUsers };
    if (nickname) typingUsers[chatId] = nickname;
    else delete typingUsers[chatId];
    return { typingUsers };
  }),
  setOnline: (users) => set({ onlineUsers: new Set(users) }),
  setMembers: (chatId, members) => set((s) => ({ members: { ...s.members, [chatId]: members } })),
  setReactions: (messageId, reactions) => set((s) => ({ reactions: { ...s.reactions, [messageId]: reactions } })),
  toggleReaction: (messageId, emoji, userId, mine) => set((s) => {
    const byEmoji = { ...s.reactions[messageId] || {} };
    const cur = byEmoji[emoji];
    if (mine) {
      if (cur) byEmoji[emoji] = { count: Math.max(0, cur.count - 1), mine: false };
      else delete byEmoji[emoji];
    } else {
      byEmoji[emoji] = cur ? { count: cur.count + 1, mine: true } : { count: 1, mine: true };
    }
    if (Object.keys(byEmoji).length === 0) delete s.reactions[messageId];
    return { reactions: { ...s.reactions, [messageId]: byEmoji } };
  })
}));
function snapshot() {
  const session = readSession();
  return {
    user: session?.user ?? null,
    accessToken: session?.access ?? null,
    refreshToken: session?.refresh ?? null
  };
}
function applySession(data, remember) {
  saveSession(data, remember);
  const next = snapshot();
  return { user: next.user, accessToken: next.accessToken, refreshToken: next.refreshToken, tempToken: null, pendingRemember: rememberPreference() };
}
const initial = snapshot();
const useAuthStore = create((set, get) => ({
  user: initial.user,
  accessToken: initial.accessToken,
  refreshToken: initial.refreshToken,
  tempToken: null,
  loading: false,
  pendingRemember: rememberPreference(),
  init: () => set(snapshot()),
  login: async (login, password, remember = rememberPreference()) => {
    const { data } = await authApi.login({ login, password });
    if (data.requiresTwoFactor) {
      set({ tempToken: data.tempToken, pendingRemember: remember });
      return { requiresTwoFactor: true };
    }
    set(applySession(data, remember));
    return {};
  },
  verify2fa: async (code, remember) => {
    const tempToken = get().tempToken;
    if (!tempToken) throw new Error("tempToken missing");
    const { data } = await authApi.validate2fa({ code, tempToken });
    set(applySession(data, remember ?? get().pendingRemember));
  },
  logout: async () => {
    const rt = get().refreshToken;
    try {
      if (rt) await authApi.logout(rt);
    } catch {
    }
    clearSession();
    set({ user: null, accessToken: null, refreshToken: null, tempToken: null, pendingRemember: rememberPreference() });
  },
  setUser: (u) => {
    patchSession({ user: u });
    set({ user: u });
  }
}));
function cn(...classes) {
  return classes.filter(Boolean).join(" ");
}
function timeShort(iso) {
  if (!iso) return "";
  const d = new Date(iso.includes(" ") ? iso.replace(" ", "T") + "Z" : iso);
  const now = /* @__PURE__ */ new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (now.getTime() - d.getTime() < 6 * 864e5) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "2-digit", month: "2-digit" });
}
const GlassButton = forwardRef(({ variant = "default", className, glass = true, children, loading, disabled, ...rest }, ref) => /* @__PURE__ */ jsx("button", { ref, disabled: disabled || loading, className: cn("glass-btn", variant !== "default" && variant, className), ...rest, children: loading ? /* @__PURE__ */ jsxs("span", { className: "typing-dots", children: [
  /* @__PURE__ */ jsx("span", {}),
  /* @__PURE__ */ jsx("span", {}),
  /* @__PURE__ */ jsx("span", {})
] }) : children }));
forwardRef(({ label, error, className, ...rest }, ref) => /* @__PURE__ */ jsxs("label", { className: "col gap-6", style: { width: "100%" }, children: [
  label && /* @__PURE__ */ jsx("span", { className: "text-sm", children: label }),
  /* @__PURE__ */ jsx("input", { ref, className: cn("glass-input", className), ...rest }),
  error && /* @__PURE__ */ jsx("span", { className: "text-faint", style: { color: "var(--danger)" }, children: error })
] }));
function GlassAvatar({ src, name, size = 48, online }) {
  return /* @__PURE__ */ jsxs("span", { className: "glass-avatar", style: { width: size, height: size, fontSize: size * 0.38 }, children: [
    src ? /* @__PURE__ */ jsx("img", { src, alt: "" }) : (name || "?").slice(0, 2).toUpperCase(),
    online && /* @__PURE__ */ jsx("i", { className: "online-dot" })
  ] });
}
function Modal({ title, children, onClose }) {
  return /* @__PURE__ */ jsx("div", { className: "modal-backdrop", onClick: onClose, children: /* @__PURE__ */ jsxs("div", { className: "glass-panel modal", onClick: (e) => e.stopPropagation(), children: [
    title && /* @__PURE__ */ jsx("h2", { className: "page-title", style: { marginBottom: 14 }, children: title }),
    children
  ] }) });
}
const icons = {
  chat: "M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z",
  send: "M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z",
  check: "M20 6 9 17l-5-5",
  checkDouble: "M18 6 7 17l-4-4M22 10l-7.5 7.5",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35",
  plus: "M12 5v14M5 12h14",
  close: "M18 6 6 18M6 6l12 12",
  trash: "M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6",
  edit: "M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z",
  bookmark: "M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  lock: "M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2zM7 11V7a5 5 0 0 1 10 0v4",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  eye: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24M1 1l22 22",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  key: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3",
  phone: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.08 4.18 2 2 0 0 1 4.07 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42",
  moon: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z",
  camera: "M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  image: "M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM8.5 11a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21",
  paperclip: "M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48",
  smile: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01",
  arrowLeft: "M19 12H5M12 19l-7-7 7-7",
  copy: "M20 9h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
  refresh: "M23 4v6h-6M1 20v-6h6M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0",
  alert: "M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z",
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  filter: "M22 3H2l8 9.46V19l4 2v-8.54L22 3z",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  mic: "M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8",
  reply: "M9 17l-5-5 5-5M4 12h11a4 4 0 0 0 4-4V7",
  video: "M23 7l-7 5 7 5V7zM14 5H3a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z",
  play: "M5 3l14 9-14 9V3z",
  pause: "M6 4h4v16H6zM14 4h4v16h-4z",
  volume: "M11 5L6 9H2v6h4l5 4V5zM19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07",
  volumeOff: "M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6",
  micOff: "M1 1l22 22M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23M12 19v4",
  flip: "M23 4v6h-6M1 20v-6h6M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15",
  clock: "M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zM12 7v5l4 3",
  expand: "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7",
  file: "M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM13 2v7h7",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  folderPlus: "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2zM12 11v6M9 14h6",
  chevronLeft: "M15 18l-6-6 6-6",
  chevronRight: "M9 18l6-6-6-6",
  monitor: "M22 5.5V2h-1v2h-2V2h-1v3.5L9 11l4 4 9-9v0.5zM22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5.5l4 4H20a2 2 0 0 1 2 2v1h0V8h0v11zM9 3a2 2 0 0 1 2 2v1.5L9 11l-2-2A2 2 0 0 1 7 5V5a2 2 0 0 1 2-2h0z",
  smartphone: "M17 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-6 18a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm6-20a3 3 0 0 1 3 3v3H4V5a3 3 0 0 1 3-3h10z",
  database: "M12 2C8.13 2 5 2.97 5 5v6c0 2.33 1.54 4.36 3.86 5.35.06-.18.14-.35.26-.51L12 8.5l3.88 7.84c.12.17.2.33.26.51C17.46 17.36 19 15.33 19 11V5c0-2.03-3.13-3-7-3s-7 .97-7 3v6c0 2.33 1.54 4.36 3.86 5.35.07-.19.16-.36.26-.53L12 9.5l3.88 7.82c.1.17.19.35.26.53C17.46 17.36 19 15.33 19 11V5c0-2.03-3.13-3-7-3z"
};
const Icon = forwardRef(({ name, size = 22, color = "currentColor", strokeWidth = 2, spring = "smooth", className, label, style }, ref) => {
  const d = icons[name] ?? icons.chat;
  return /* @__PURE__ */ jsx(
    MorphIcon,
    {
      ref,
      icon: d,
      size,
      color,
      strokeWidth,
      spring,
      reducedMotion: "user",
      className,
      label,
      "aria-hidden": label ? void 0 : true,
      focusable: "false",
      style
    }
  );
});
function FoldersBar({ folders: folders2, active, onSelect, onCreate, onEdit, onDelete }) {
  const { t } = useI18n();
  const system = [
    { id: "all", label: t("allChats") },
    { id: "private", label: t("personal") },
    { id: "group", label: t("groups") },
    { id: "saved", label: t("saved") }
  ];
  return /* @__PURE__ */ jsxs("div", { className: "folders-bar", role: "tablist", "aria-label": t("folders"), children: [
    system.map((s) => /* @__PURE__ */ jsx(
      "button",
      {
        role: "tab",
        "aria-selected": active === s.id,
        className: cn("folder-chip", active === s.id && "active"),
        onClick: () => onSelect(s.id),
        children: s.label
      },
      s.id
    )),
    folders2.map((f) => /* @__PURE__ */ jsxs(
      "button",
      {
        role: "tab",
        "aria-selected": active === f.id,
        className: cn("folder-chip custom", active === f.id && "active"),
        onClick: () => onSelect(f.id),
        onContextMenu: (e) => {
          e.preventDefault();
          onEdit(f);
        },
        title: t("editFolder"),
        children: [
          /* @__PURE__ */ jsx("i", { className: "folder-dot", style: { background: f.color } }),
          f.name,
          onDelete && /* @__PURE__ */ jsx(
            "button",
            {
              type: "button",
              "aria-label": t("deleteFolder"),
              title: t("deleteFolder"),
              onClick: (e) => {
                e.stopPropagation();
                onDelete(f.id);
              },
              className: "folder-delete",
              children: /* @__PURE__ */ jsx(Icon, { name: "trash", size: 12 })
            }
          )
        ]
      },
      f.id
    )),
    /* @__PURE__ */ jsx("button", { className: "folder-chip add", onClick: onCreate, "aria-label": t("newFolder"), title: t("newFolder"), children: /* @__PURE__ */ jsx(Icon, { name: "folderPlus", size: 16 }) })
  ] });
}
const COLORS = ["#5b8cff", "#8b5cf6", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#ec4899"];
const TYPES = ["private", "group", "saved"];
function FolderModal({ folder: folder2, chats: chats2, onClose, onSave, onDelete }) {
  const { t } = useI18n();
  const [name, setName] = useState(folder2?.name || "");
  const [color, setColor] = useState(folder2?.color || COLORS[0]);
  const [types, setTypes] = useState(folder2?.types || []);
  const [chatIds, setChatIds] = useState(folder2?.chatIds || []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const chatTitle = (c) => c.type === "saved" ? t("saved") : c.title || t("chats");
  function toggleChat(id) {
    setChatIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  }
  async function submit() {
    if (!name.trim()) {
      setError(t("folderNameRequired"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), color, chatIds, types });
    } catch (e) {
      setError(e?.message || t("error"));
    } finally {
      setSaving(false);
    }
  }
  return /* @__PURE__ */ jsx(Modal, { title: folder2 ? t("editFolder") : t("newFolder"), onClose, children: /* @__PURE__ */ jsxs("div", { className: "col gap-6", children: [
    /* @__PURE__ */ jsx(
      "input",
      {
        className: "glass-input",
        value: name,
        onChange: (e) => setName(e.target.value),
        placeholder: t("folderName"),
        maxLength: 40,
        autoFocus: true
      }
    ),
    error && /* @__PURE__ */ jsx("span", { className: "text-faint", style: { color: "var(--danger)" }, children: error }),
    /* @__PURE__ */ jsx("span", { className: "text-sm", children: t("folderColor") }),
    /* @__PURE__ */ jsx("div", { className: "row gap-6", style: { flexWrap: "wrap" }, children: COLORS.map((c) => /* @__PURE__ */ jsx(
      "button",
      {
        className: cn("color-dot", color === c && "active"),
        style: { background: c },
        onClick: () => setColor(c),
        "aria-label": c
      },
      c
    )) }),
    /* @__PURE__ */ jsx("span", { className: "text-sm", children: t("folderAutoTypes") }),
    /* @__PURE__ */ jsx("div", { className: "row gap-6", style: { flexWrap: "wrap" }, children: TYPES.map((tp) => /* @__PURE__ */ jsx("button", { className: cn("glass-btn", types.includes(tp) && "primary"), style: { padding: "7px 14px", fontSize: 13 }, onClick: () => setTypes((prev) => prev.includes(tp) ? prev.filter((x) => x !== tp) : [...prev, tp]), children: t(tp === "private" ? "personal" : tp === "group" ? "groups" : "saved") }, tp)) }),
    /* @__PURE__ */ jsx("span", { className: "text-sm", children: t("folderChats") }),
    /* @__PURE__ */ jsxs("div", { className: "folder-chat-list", children: [
      chats2.map((c) => {
        const selected = chatIds.includes(c.id);
        return /* @__PURE__ */ jsxs("button", { className: cn("folder-chat", selected && "selected"), onClick: () => toggleChat(c.id), children: [
          /* @__PURE__ */ jsx(GlassAvatar, { src: c.avatarUrl, name: chatTitle(c), size: 34 }),
          /* @__PURE__ */ jsx("span", { className: "folder-chat-name", children: chatTitle(c) }),
          /* @__PURE__ */ jsx("span", { className: "folder-chat-check", children: selected ? /* @__PURE__ */ jsx(Icon, { name: "check", size: 16 }) : null })
        ] }, c.id);
      }),
      !chats2.length && /* @__PURE__ */ jsx("span", { className: "text-faint", children: t("noChats") })
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "row gap-6", children: [
      /* @__PURE__ */ jsx(GlassButton, { variant: "primary", style: { flex: 1 }, onClick: () => void submit(), loading: saving, children: t("save") }),
      folder2 && onDelete && /* @__PURE__ */ jsxs(GlassButton, { variant: "danger", style: { flex: 1 }, onClick: () => void onDelete(folder2.id), children: [
        /* @__PURE__ */ jsx(Icon, { name: "trash", size: 16 }),
        " ",
        t("deleteFolder")
      ] }),
      /* @__PURE__ */ jsx(GlassButton, { style: { flex: 1 }, onClick: onClose, children: t("cancel") })
    ] })
  ] }) });
}
function ChatsPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { chats: chats2, loadChats, loadingChats } = useChatStore();
  const [folder2, setFolder] = useState("all");
  const [folders2, setFolders] = useState([]);
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [viewArchived, setViewArchived] = useState(false);
  useEffect(() => {
    loadChats();
  }, []);
  useEffect(() => {
    foldersApi.list().then((r) => setFolders(r.data)).catch(() => {
    });
  }, []);
  const refreshFolders = async () => {
    const { data } = await foldersApi.list().catch(() => ({ data: [] }));
    setFolders(data);
  };
  const visible2 = useMemo(() => {
    const base = folder2 === "all" || folders2.some((f) => f.id === folder2) ? chats2 : chats2.filter((c) => c.type === folder2);
    const filtered = viewArchived ? base.filter((c) => Boolean(c.archived)) : base.filter((c) => !Boolean(c.archived));
    if (folder2 === "all" || !folders2.some((f) => f.id === folder2)) return filtered;
    const active = folders2.find((f) => f.id === folder2);
    return filtered.filter((c) => folderMatches(active, c));
  }, [chats2, folder2, folders2, viewArchived]);
  const sorted = useMemo(
    () => [...visible2].sort((a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime()),
    [visible2]
  );
  const title = (c) => c.type === "saved" ? t("saved") : c.title || t("chats");
  const open = (c) => nav(`/chats/${c.id}`);
  const toggleArchive = async (c) => {
    try {
      if (c.archived) await chatsApi.unarchive(c.id);
      else await chatsApi.archive(c.id);
      setChatsArchived(c.id, !c.archived);
    } catch {
    }
  };
  const setChatsArchived = (id, archived) => {
    useChatStore.setState((state) => {
      return {
        chats: state.chats.map((chat) => {
          if (chat.id === id) return { ...chat, archived };
          return chat;
        })
      };
    });
  };
  const preview = (c) => {
    const parts = previewParts(c);
    const icon = parts.icon || "file";
    if (parts.kind === "caption") return /* @__PURE__ */ jsxs("span", { className: "row gap-6", style: { display: "inline-flex" }, children: [
      c.lastMessageType !== "text" ? /* @__PURE__ */ jsx(Icon, { name: icon, size: 13 }) : null,
      parts.text
    ] });
    if (parts.kind === "label") return /* @__PURE__ */ jsxs("span", { className: "row gap-6", style: { display: "inline-flex" }, children: [
      /* @__PURE__ */ jsx(Icon, { name: icon, size: 13 }),
      t(parts.labelKey),
      parts.detail
    ] });
    return /* @__PURE__ */ jsx(Fragment, { children: parts.text });
  };
  return /* @__PURE__ */ jsxs("div", { className: "page", children: [
    /* @__PURE__ */ jsxs("div", { className: "mac-glass-panel page-head", style: { "--glass-fluidity": 1 }, children: [
      /* @__PURE__ */ jsx("h1", { className: "page-title", children: t("chats") }),
      /* @__PURE__ */ jsx("span", { className: "spacer" }),
      /* @__PURE__ */ jsxs(GlassButton, { variant: "primary", style: { padding: "10px 14px" }, onClick: () => nav("/chats/new"), children: [
        /* @__PURE__ */ jsx(Icon, { name: "plus", size: 18 }),
        " ",
        t("newChat")
      ] }),
      /* @__PURE__ */ jsxs(GlassButton, { style: { padding: "10px 14px" }, onClick: () => setViewArchived(!viewArchived), children: [
        /* @__PURE__ */ jsx(Icon, { name: viewArchived ? "chat" : "clock", size: 16 }),
        " ",
        viewArchived ? t("chatsActive") : t("chatsArchived")
      ] })
    ] }),
    /* @__PURE__ */ jsx(
      FoldersBar,
      {
        folders: folders2,
        active: folder2,
        onSelect: setFolder,
        onCreate: () => setCreating(true),
        onEdit: setEditing,
        onDelete: async (id) => {
          await foldersApi.remove(id);
          setFolder((prev) => prev === id ? "all" : prev);
          await refreshFolders();
        }
      }
    ),
    /* @__PURE__ */ jsx("div", { className: "scroll", style: { "--glass-fluidity": 0.8 }, children: /* @__PURE__ */ jsxs("div", { className: "list", children: [
      loadingChats && !chats2.length && /* @__PURE__ */ jsx("div", { className: "center-empty", children: /* @__PURE__ */ jsxs("div", { className: "typing-dots", children: [
        /* @__PURE__ */ jsx("span", {}),
        /* @__PURE__ */ jsx("span", {}),
        /* @__PURE__ */ jsx("span", {})
      ] }) }),
      !loadingChats && !sorted.length && /* @__PURE__ */ jsxs("div", { className: "center-empty", children: [
        /* @__PURE__ */ jsx(Icon, { name: "chat", size: 42 }),
        /* @__PURE__ */ jsx("h2", { style: { fontSize: 17 }, children: folder2 === "all" || folders2.some((f) => f.id === folder2) ? t("noChats") : t("folderEmpty") }),
        /* @__PURE__ */ jsxs(GlassButton, { variant: "primary", onClick: () => folder2 === "all" ? nav("/chats/new") : setFolder("all"), children: [
          /* @__PURE__ */ jsx(Icon, { name: folder2 === "all" ? "plus" : "chat", size: 16 }),
          " ",
          folder2 === "all" ? t("newChat") : t("allChats")
        ] })
      ] }),
      sorted.map((c, i) => /* @__PURE__ */ jsxs("div", { className: "chat-item", style: { ["--i"]: String(Math.min(i, 8)) }, onClick: () => open(c), children: [
        /* @__PURE__ */ jsx(GlassAvatar, { src: c.type === "saved" ? void 0 : c.avatarUrl, name: c.type === "saved" ? t("saved") : title(c), size: 50 }),
        /* @__PURE__ */ jsxs("div", { className: "meta", children: [
          /* @__PURE__ */ jsxs("div", { className: "row", children: [
            /* @__PURE__ */ jsx("span", { className: "name", children: title(c) }),
            /* @__PURE__ */ jsx("span", { className: "time", children: timeShort(c.lastMessageAt) })
          ] }),
          /* @__PURE__ */ jsx("div", { className: "preview", children: c.lastMessageText || c.lastMessageType && c.lastMessageType !== "text" ? /* @__PURE__ */ jsxs(Fragment, { children: [
            c.lastMessageSenderId === user?.id ? `${t("you")}: ` : "",
            preview(c)
          ] }) : c.type === "saved" ? t("savedDesc") : "" })
        ] }),
        !!c.unreadCount && c.lastMessageSenderId !== user?.id && /* @__PURE__ */ jsx("span", { className: "unread-badge", children: c.unreadCount > 99 ? "99+" : c.unreadCount }),
        /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: (e) => {
          e.stopPropagation();
          toggleArchive(c);
        }, "aria-label": c.archived ? t("unarchiveChat") : t("archiveChat"), children: /* @__PURE__ */ jsx(Icon, { name: "bookmark", size: 15 }) })
      ] }, c.id))
    ] }) }),
    (creating || editing) && /* @__PURE__ */ jsx(
      FolderModal,
      {
        folder: editing,
        chats: chats2,
        onClose: () => {
          setCreating(false);
          setEditing(null);
        },
        onSave: async (dto) => {
          if (editing) await foldersApi.update(editing.id, dto);
          else await foldersApi.create(dto);
          await refreshFolders();
          setCreating(false);
          setEditing(null);
        },
        onDelete: async (id) => {
          await foldersApi.remove(id);
          setFolder((prev) => prev === id ? "all" : prev);
          await refreshFolders();
          setEditing(null);
        }
      }
    )
  ] });
}
function previewParts(c) {
  const type = c.lastMessageType || "text";
  const icon = type === "video" ? "video" : type === "voice" ? "mic" : type === "image" ? "image" : "file";
  const isService = c.lastMessageIsService == null ? null : Boolean(c.lastMessageIsService);
  const serviceText = isService === true || isService == null && isBackendLabel(c.lastMessageText);
  const authored = c.lastMessageText && !serviceText ? c.lastMessageText : "";
  if (authored) return { kind: "caption", text: authored, icon };
  if (c.lastMessageLabel) {
    return { kind: "label", text: "", icon, labelKey: c.lastMessageLabel, detail: c.lastMessageDetail ? ` · ${c.lastMessageDetail}` : "" };
  }
  if (type !== "text") {
    const labelKey = mediaPreviewKey(type) || "";
    return { kind: "label", text: "", icon, labelKey, detail: "" };
  }
  return { kind: "text", text: c.lastMessageText || "" };
}
function folderMatches(folder2, chat) {
  const ids = Array.isArray(folder2.chatIds) ? folder2.chatIds : [];
  const types = Array.isArray(folder2.types) ? folder2.types : [];
  if (ids.includes(chat.id)) return true;
  if (chat.type && types.includes(chat.type)) return true;
  return false;
}
const BACKEND_LABELS = ["Голосовое сообщение", "Фото", "Файл", "[videomessage]"];
function isBackendLabel(text) {
  if (!text) return false;
  return BACKEND_LABELS.some((l) => text === l || text.startsWith(`${l} · `));
}
const MAX_VIDEO_SECONDS = 60;
const MIME_CANDIDATES$1 = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4;codecs=avc1"
];
function pickRecorderMime() {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return null;
  for (const mime of MIME_CANDIDATES$1) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
    }
  }
  return null;
}
function baseMime(mime) {
  return String(mime).split(";")[0].trim() || "video/webm";
}
function isRecordingSupported() {
  return typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined" && !!pickRecorderMime();
}
function formatDuration(seconds) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const total = Math.round(safe);
  const h = Math.floor(total / 3600);
  const m = Math.floor(total % 3600 / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function fileToDataUrl(file2, mime) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error("read-failed"));
    r.readAsDataURL(file2);
  }).then((url) => {
    const type = mime || file2.type;
    if (!type || url.startsWith(`data:${type};`)) return url;
    return url.replace(/^data:[^;,]*;/, `data:${type};`);
  });
}
function blobToDataUrl(blob, mime) {
  if (!blob || blob.size === 0) return Promise.resolve("");
  return fileToDataUrl(blob, mime);
}
function probeElementDuration(el, timeout = 6e3) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => finish(0), timeout);
    const finish = (value) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      el.removeAttribute("src");
      resolve(value);
    };
    const readDuration = () => {
      const d = el.duration;
      if (Number.isFinite(d) && d > 0) finish(d);
      else if (d !== Infinity) finish(0);
      else {
        try {
          el.currentTime = 1e101;
        } catch {
          finish(0);
        }
      }
    };
    el.onloadedmetadata = readDuration;
    el.ondurationchange = readDuration;
    el.ontimeupdate = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) finish(el.duration);
    };
    el.onerror = () => finish(0);
  });
}
function probeVideo(src, maxSeconds, timeout = 6e3) {
  return new Promise((resolve) => {
    const el = document.createElement("video");
    el.preload = "metadata";
    el.muted = true;
    el.playsInline = true;
    probeElementDuration(el, timeout).then((d) => {
      resolve({ duration: d > maxSeconds + 1 ? maxSeconds : d, width: el.videoWidth, height: el.videoHeight });
    });
    el.src = src;
    el.load();
  });
}
function captureFrame(src, maxSize = 360, atTime = 0.1, timeout = 3e3) {
  return new Promise((resolve) => {
    const el = document.createElement("video");
    el.preload = "metadata";
    el.muted = true;
    el.playsInline = true;
    el.crossOrigin = "anonymous";
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        el.removeAttribute("src");
        resolve(value);
      }
    };
    const timer = window.setTimeout(() => finish(""), timeout);
    const draw = () => {
      try {
        const w = el.videoWidth, h = el.videoHeight;
        if (!w || !h) {
          finish("");
          return;
        }
        const scale = Math.min(1, maxSize / Math.max(w, h));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          finish("");
          return;
        }
        ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL("image/jpeg", 0.72));
      } catch {
        finish("");
      }
    };
    el.onloadeddata = () => {
      const target = Math.min(atTime, Math.max(0, (Number.isFinite(el.duration) ? el.duration : 1) - 0.05));
      try {
        el.currentTime = target;
      } catch {
        draw();
        return;
      }
      el.onseeked = draw;
    };
    el.onerror = () => finish("");
    el.src = src;
    el.load();
  });
}
const players = /* @__PURE__ */ new Set();
function registerPlayer(el) {
  if (!el) return;
  players.add(el);
}
function unregisterPlayer(el) {
  if (!el) return;
  players.delete(el);
  try {
    el.pause();
  } catch {
  }
}
function pauseOtherPlayers(current) {
  players.forEach((p) => {
    if (p !== current && !p.paused) {
      try {
        p.pause();
      } catch {
      }
    }
  });
}
const video = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
  __proto__: null,
  MAX_VIDEO_SECONDS,
  baseMime,
  blobToDataUrl,
  captureFrame,
  fileToDataUrl,
  formatDuration,
  isRecordingSupported,
  pauseOtherPlayers,
  pickRecorderMime,
  probeElementDuration,
  probeVideo,
  registerPlayer,
  unregisterPlayer
}, Symbol.toStringTag, { value: "Module" }));
function useEmojiList(category) {
  const [data, setData] = useState([]);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    try {
      setData(await emojiApi.list(category).then((r) => r.data || []));
    } catch (e) {
      setError(e);
      setData([]);
    }
  }, [category]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, reload: load };
}
const animationCache = /* @__PURE__ */ new Map();
function useEmojiAnimation(shortcode) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [unicode, setUnicode] = useState(shortcode);
  useEffect(() => {
    setData(null);
    setError(null);
    let promise = animationCache.get(shortcode);
    if (!promise) {
      promise = (async () => {
        const [meta, anim] = await Promise.all([
          emojiApi.get(shortcode).then((r) => r.data || {}),
          api.get(emojiApi.lottie(shortcode)).then((r) => r.data)
        ]);
        return { data: anim, unicode: meta?.unicodeFallback || shortcode };
      })();
      animationCache.set(shortcode, promise);
    }
    promise.then(({ data: anim, unicode: u }) => {
      setData(anim);
      setUnicode(u);
    }).catch((e) => {
      setError(e);
      setData(null);
    });
  }, [shortcode]);
  return { data, error, unicode };
}
const MAX_EMOJI_ANIMATIONS = 30;
const controls = /* @__PURE__ */ new Map();
const visible = /* @__PURE__ */ new Set();
const playing = /* @__PURE__ */ new Set();
function attemptFill() {
  while (playing.size > MAX_EMOJI_ANIMATIONS) {
    const id = playing.values().next().value;
    if (id === void 0) break;
    playing.delete(id);
    controls.get(id)?.pause();
  }
  for (const id of visible) {
    if (playing.has(id) || playing.size >= MAX_EMOJI_ANIMATIONS) continue;
    const c = controls.get(id);
    if (!c) continue;
    playing.add(id);
    c.play();
  }
}
function registerEmoji(id, c) {
  controls.set(id, c);
  attemptFill();
  return () => {
    controls.delete(id);
    visible.delete(id);
    playing.delete(id);
    c.pause();
    attemptFill();
  };
}
function setEmojiVisible(id, v) {
  if (v) visible.add(id);
  else visible.delete(id);
  attemptFill();
}
function EmojiBubble({ shortcode, unicode, size = 32 }) {
  const instanceId = `${shortcode}:${useId()}`;
  const container = useRef(null);
  const { data: animation, error } = useEmojiAnimation(shortcode);
  const lottie = useLottie({ src: animation, loop: true, autoplay: false, renderer: "svg" });
  useEffect(() => {
    const obs = new IntersectionObserver((entries) => {
      setEmojiVisible(instanceId, entries[0].isIntersecting);
    }, { threshold: 0, rootMargin: "100px" });
    if (container.current) obs.observe(container.current);
    return () => obs.disconnect();
  }, [instanceId]);
  useEffect(() => {
    const unregister = registerEmoji(instanceId, { play: lottie.play, pause: lottie.pause });
    return unregister;
  }, [instanceId, lottie.play, lottie.pause]);
  const setRef = useCallback((node) => {
    lottie.setDisplayRef(node);
    container.current = node;
  }, [lottie.setDisplayRef]);
  if (error || !animation) {
    return /* @__PURE__ */ jsx("span", { className: "emoji-fallback", "aria-label": unicode, style: { fontSize: size, lineHeight: 1 }, children: unicode });
  }
  return /* @__PURE__ */ jsx("span", { className: "emoji-wrap", style: { fontSize: size, lineHeight: 1 }, children: /* @__PURE__ */ jsx("div", { className: "emoji-bubble", ref: setRef, style: { width: size, height: size, display: "inline-block" }, children: /* @__PURE__ */ jsx("div", { style: { width: "100%", height: "100%" } }) }) });
}
const EMOJI_RE = /:([a-z0-9_-]{2,64}):/g;
const UNICODE = {
  fire: "🔥",
  heart: "❤️",
  laugh: "😂",
  thumbsup: "👍",
  party: "🎉",
  clap: "👏",
  wow: "😮",
  cool: "😎",
  smile: "🙂",
  sad: "😢",
  angry: "😠",
  love: "😍",
  wow2: "😲",
  haha: "😆",
  cry: "😭",
  kiss: "😘",
  hi: "👋"
};
function parseEmoji(text) {
  const parts = [];
  let lastIndex = 0;
  EMOJI_RE.lastIndex = 0;
  let match;
  while (match = EMOJI_RE.exec(text)) {
    if (match.index > lastIndex) parts.push({ type: "text", text: text.slice(lastIndex, match.index) });
    parts.push({ type: "emoji", shortcode: match[1], unicode: UNICODE[match[1]] || match[1] });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) parts.push({ type: "text", text: text.slice(lastIndex) });
  return parts.length ? parts : [{ type: "text", text }];
}
function EmojiText({ text, size = 15 }) {
  const parts = useMemo(() => parseEmoji(text), [text]);
  return /* @__PURE__ */ jsx("span", { className: "emoji-text", style: { lineHeight: 1.4 }, children: parts.map(
    (part, i) => part.type === "emoji" ? /* @__PURE__ */ jsx(EmojiBubble, { shortcode: part.shortcode, unicode: part.unicode, size }, i) : /* @__PURE__ */ jsx("span", { children: part.text }, i)
  ) });
}
const CATEGORIES = ["emoji", "activity", "objects", "symbols", "flags"];
const CAT_LABELS = {
  emoji: "Эмодзи",
  activity: "Активность",
  objects: "Объекты",
  symbols: "Символы",
  flags: "Флаги"
};
function EmojiPicker({ open, onClose, onSelect }) {
  const { t } = useI18n();
  const { data: emoji } = useEmojiList();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(null);
  const [preview, setPreview] = useState(null);
  const searchRef = useRef(null);
  const byCategory = useMemo(() => {
    const list = Array.isArray(emoji) ? emoji : [];
    return CATEGORIES.reduce((acc, c) => {
      acc[c] = list.filter((e) => e.category === c);
      return acc;
    }, {});
  }, [emoji]);
  const filtered = useMemo(() => {
    const q = query.toLowerCase();
    return Object.values(byCategory).flat().filter((e) => {
      const matchCat = !category || e.category === category;
      const matchText = !q || String(e.shortcode).includes(q) || String(e.unicodeFallback || "").includes(q);
      return matchCat && matchText;
    });
  }, [byCategory, query, category]);
  return /* @__PURE__ */ jsx(Modal, { title: t("emojiPicker"), onClose, children: /* @__PURE__ */ jsxs("div", { className: "row gap-6", style: { display: "flex" }, children: [
    /* @__PURE__ */ jsxs("div", { className: "emoji-picker-sidebar", children: [
      /* @__PURE__ */ jsx(
        "input",
        {
          className: "glass-input",
          ref: searchRef,
          autoFocus: true,
          placeholder: t("emojiSearch"),
          value: query,
          onChange: (e) => setQuery(e.target.value)
        }
      ),
      /* @__PURE__ */ jsx("div", { className: "emoji-categories", style: { marginTop: 10 }, children: CATEGORIES.map((c) => /* @__PURE__ */ jsx(
        "button",
        {
          className: cn("emoji-cat", category === c && "active"),
          onClick: () => setCategory(category === c ? null : c),
          children: CAT_LABELS[c] || c
        },
        c
      )) })
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "emoji-picker-grid", children: [
      filtered.length === 0 && /* @__PURE__ */ jsx("span", { className: "text-faint", children: t("emojiNoneFound") }),
      filtered.map((e) => /* @__PURE__ */ jsxs(
        "button",
        {
          className: "emoji-item",
          onClick: () => {
            onSelect(e.shortcode);
            onClose();
          },
          title: e.unicodeFallback || e.shortcode,
          onMouseEnter: () => setPreview(e.shortcode),
          children: [
            /* @__PURE__ */ jsx(EmojiBubble, { shortcode: e.shortcode, unicode: e.unicodeFallback || e.shortcode, size: 40 }),
            /* @__PURE__ */ jsx("div", { className: "emoji-label", style: { fontSize: 12, marginTop: 4 }, children: e.unicodeFallback || ":" + e.shortcode + ":" })
          ]
        },
        e.shortcode
      ))
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "emoji-picker-preview", children: [
      /* @__PURE__ */ jsx("div", { className: "emoji-preview-title", children: t("emojiPreview") }),
      /* @__PURE__ */ jsx("div", { className: "emoji-preview-bubble", children: preview ? /* @__PURE__ */ jsx(EmojiBubble, { shortcode: preview, unicode: preview, size: 72 }) : /* @__PURE__ */ jsx("span", { className: "text-faint", children: t("emojiPickOne") }) })
    ] })
  ] }) });
}
function SeekBar({ current, duration, buffered = 0, onSeek, compact, label }) {
  const ref = useRef(null);
  const draggingRef = useRef(false);
  const total = duration > 0 ? duration : 0;
  const ratio = total ? Math.min(Math.max(current / total, 0), 1) : 0;
  const bufferedRatio = total ? Math.min(Math.max(buffered / total, 0), 1) : 0;
  const seekFromEvent = useCallback((clientX) => {
    const el = ref.current;
    if (!el || !total) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const next = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    onSeek(next * total);
  }, [onSeek, total]);
  const onPointerDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const el = ref.current;
    if (!el || !total) return;
    draggingRef.current = true;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
    }
    seekFromEvent(e.clientX);
  };
  const onPointerMove = (e) => {
    if (!draggingRef.current) return;
    seekFromEvent(e.clientX);
  };
  const endDrag = (e) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const el = ref.current;
    if (el) {
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
      }
    }
  };
  const onKeyDown = (e) => {
    if (!total) return;
    const step = e.shiftKey ? 10 : 5;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      onSeek(Math.min(current + step, total));
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      onSeek(Math.max(current - step, 0));
    }
    if (e.key === "Home") {
      e.preventDefault();
      onSeek(0);
    }
    if (e.key === "End") {
      e.preventDefault();
      onSeek(total);
    }
  };
  return /* @__PURE__ */ jsxs("div", { className: `seekbar ${compact ? "compact" : ""}`, children: [
    /* @__PURE__ */ jsxs(
      "div",
      {
        ref,
        className: "seekbar-track",
        role: "slider",
        tabIndex: 0,
        "aria-label": label,
        "aria-valuemin": 0,
        "aria-valuemax": Math.round(total),
        "aria-valuenow": Math.round(current),
        onPointerDown,
        onPointerMove,
        onPointerUp: endDrag,
        onPointerCancel: endDrag,
        onLostPointerCapture: endDrag,
        onKeyDown,
        children: [
          /* @__PURE__ */ jsx("i", { className: "seekbar-buffered", style: { width: `${bufferedRatio * 100}%` } }),
          /* @__PURE__ */ jsx("i", { className: "seekbar-fill", style: { width: `${ratio * 100}%` } }),
          /* @__PURE__ */ jsx("i", { className: "seekbar-thumb", style: { left: `${ratio * 100}%` } })
        ]
      }
    ),
    !compact && /* @__PURE__ */ jsxs("div", { className: "seekbar-time", children: [
      /* @__PURE__ */ jsx("span", { children: formatDuration(current) }),
      /* @__PURE__ */ jsx("span", { children: formatDuration(total) })
    ] })
  ] });
}
function VideoMessageBubble({ media, meta, onExpand }) {
  const { t } = useI18n();
  const videoRef = useRef(null);
  const [playing2, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(media.duration || 0);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    registerPlayer(el);
    return () => unregisterPlayer(el);
  }, []);
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onTime = () => {
      setTime(el.currentTime);
      if (el.buffered.length) setBuffered(el.buffered.end(el.buffered.length - 1));
    };
    const onMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
    };
    const onEnd = () => {
      setPlaying(false);
      setTime(0);
      el.currentTime = 0;
    };
    const onPlay = () => {
      pauseOtherPlayers(el);
      setPlaying(true);
    };
    const onPause = () => setPlaying(false);
    const onError = () => {
      setFailed(true);
      setPlaying(false);
    };
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("progress", onTime);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("durationchange", onMeta);
    el.addEventListener("ended", onEnd);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("error", onError);
    return () => {
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("progress", onTime);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("durationchange", onMeta);
      el.removeEventListener("ended", onEnd);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("error", onError);
    };
  }, []);
  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => setFailed(true));
    } else el.pause();
  };
  const seek = (seconds) => {
    const el = videoRef.current;
    if (!el) return;
    try {
      el.currentTime = Math.min(Math.max(seconds, 0), duration || el.duration || 0);
      setTime(el.currentTime);
    } catch {
    }
  };
  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  };
  const total = duration || media.duration || 0;
  return /* @__PURE__ */ jsxs("div", { className: `vnote ${playing2 ? "playing" : ""}`, style: { ["--size"]: "min(248px, 64vw)" }, children: [
    /* @__PURE__ */ jsx(
      "video",
      {
        ref: videoRef,
        className: "vnote-video",
        src: media.videoUrl,
        poster: media.thumbnailUrl || void 0,
        playsInline: true,
        preload: "metadata",
        onClick: togglePlay
      }
    ),
    !playing2 && !failed && /* @__PURE__ */ jsx("button", { className: "vnote-play", onClick: togglePlay, "aria-label": t("play"), children: /* @__PURE__ */ jsx(Icon, { name: "play", size: 26 }) }),
    failed ? /* @__PURE__ */ jsxs("div", { className: "vnote-failed", children: [
      /* @__PURE__ */ jsx(Icon, { name: "alert", size: 18 }),
      " ",
      t("videoUnavailable")
    ] }) : /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsxs("div", { className: "vnote-overlay", onClick: togglePlay, children: [
        /* @__PURE__ */ jsxs("span", { className: "vnote-overlay-left", children: [
          /* @__PURE__ */ jsx("span", { className: "vnote-time", children: formatDuration(playing2 ? time : total) }),
          meta && /* @__PURE__ */ jsx("span", { className: "vnote-meta", children: meta })
        ] }),
        /* @__PURE__ */ jsxs("span", { className: "vnote-actions", children: [
          /* @__PURE__ */ jsx("button", { className: "vnote-chip", onClick: (e) => {
            e.stopPropagation();
            toggleMute();
          }, "aria-label": muted ? t("unmute") : t("mute"), children: /* @__PURE__ */ jsx(Icon, { name: muted ? "volumeOff" : "volume", size: 14 }) }),
          onExpand && /* @__PURE__ */ jsx("button", { className: "vnote-chip", onClick: (e) => {
            e.stopPropagation();
            onExpand();
          }, "aria-label": t("expandVideo"), children: /* @__PURE__ */ jsx(Icon, { name: "expand", size: 14 }) })
        ] })
      ] }),
      /* @__PURE__ */ jsx("div", { className: "vnote-seek", onPointerDown: (e) => e.stopPropagation(), children: /* @__PURE__ */ jsx(SeekBar, { current: playing2 ? time : 0, duration: total, buffered, onSeek: seek, compact: true, label: t("seek") }) })
    ] })
  ] });
}
function VideoPlayerModal({ media, onClose }) {
  const { t } = useI18n();
  const videoRef = useRef(null);
  const [playing2, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(media.duration || 0);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = videoRef.current;
    if (el) registerPlayer(el);
    return () => {
      if (el) unregisterPlayer(el);
    };
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      const el = videoRef.current;
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (!el) return;
      if (e.key === " " || e.key === "k") {
        e.preventDefault();
        el.paused ? void el.play().catch(() => {
        }) : el.pause();
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        el.currentTime = Math.min(el.currentTime + 5, el.duration || 0);
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        el.currentTime = Math.max(el.currentTime - 5, 0);
      }
      if (e.key === "m") {
        el.muted = !el.muted;
        setMuted(el.muted);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const sync = () => {
      setTime(el.currentTime);
      if (el.buffered.length) setBuffered(el.buffered.end(el.buffered.length - 1));
    };
    const onMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
    };
    const onPlay = () => {
      pauseOtherPlayers(el);
      setPlaying(true);
    };
    const onPause = () => setPlaying(false);
    const onEnd = () => {
      setPlaying(false);
      setTime(0);
    };
    const onError = () => {
      setFailed(true);
      setPlaying(false);
    };
    el.addEventListener("timeupdate", sync);
    el.addEventListener("progress", sync);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("durationchange", onMeta);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onEnd);
    el.addEventListener("error", onError);
    return () => {
      el.removeEventListener("timeupdate", sync);
      el.removeEventListener("progress", sync);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("durationchange", onMeta);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onEnd);
      el.removeEventListener("error", onError);
    };
  }, []);
  const total = duration || media.duration || 0;
  const seek = (seconds) => {
    const el = videoRef.current;
    if (!el) return;
    try {
      el.currentTime = Math.min(Math.max(seconds, 0), total);
      setTime(el.currentTime);
    } catch {
    }
  };
  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => setFailed(true));
    else el.pause();
  };
  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  };
  return /* @__PURE__ */ jsx("div", { className: "modal-backdrop vplayer-backdrop", onClick: onClose, children: /* @__PURE__ */ jsxs("div", { className: "vplayer", onClick: (e) => e.stopPropagation(), role: "dialog", "aria-modal": "true", "aria-label": t("videoMessage"), children: [
    /* @__PURE__ */ jsxs("div", { className: "row gap-6 vplayer-head", children: [
      /* @__PURE__ */ jsx("span", { className: "page-title", style: { fontSize: 17 }, children: t("videoMessage") }),
      /* @__PURE__ */ jsx("span", { className: "spacer" }),
      /* @__PURE__ */ jsx("button", { className: "glass-btn", style: { padding: 10 }, onClick: toggleMute, "aria-label": muted ? t("unmute") : t("mute"), children: /* @__PURE__ */ jsx(Icon, { name: muted ? "volumeOff" : "volume" }) }),
      /* @__PURE__ */ jsx("button", { className: "glass-btn", style: { padding: 10 }, onClick: onClose, "aria-label": t("cancel"), children: /* @__PURE__ */ jsx(Icon, { name: "close" }) })
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "vplayer-stage", children: [
      /* @__PURE__ */ jsx(
        "video",
        {
          ref: videoRef,
          className: "vplayer-video",
          src: media.videoUrl,
          poster: media.thumbnailUrl || void 0,
          playsInline: true,
          preload: "auto",
          onClick: togglePlay
        }
      ),
      !playing2 && !failed && /* @__PURE__ */ jsx("button", { className: "vplayer-play", onClick: togglePlay, "aria-label": t("play"), children: /* @__PURE__ */ jsx(Icon, { name: "play", size: 34 }) }),
      failed && /* @__PURE__ */ jsxs("div", { className: "vplayer-failed", children: [
        /* @__PURE__ */ jsx(Icon, { name: "alert", size: 20 }),
        " ",
        t("videoUnavailable")
      ] })
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "vplayer-controls", children: [
      /* @__PURE__ */ jsx("button", { className: "glass-btn", style: { padding: 12, borderRadius: 999 }, onClick: togglePlay, "aria-label": playing2 ? t("pause") : t("play"), children: /* @__PURE__ */ jsx(Icon, { name: playing2 ? "pause" : "play", size: 20 }) }),
      /* @__PURE__ */ jsx("div", { className: "vplayer-seek", children: /* @__PURE__ */ jsx(SeekBar, { current: time, duration: total, buffered, onSeek: seek, label: t("seek") }) })
    ] })
  ] }) });
}
const VIDEO_CONSTRAINTS = (facing) => ({
  video: { width: { ideal: 720 }, height: { ideal: 720 }, facingMode: facing },
  audio: true
});
function useVideoRecorder({ onAutoStop } = {}) {
  const [phase, setPhase] = useState("starting");
  const [error, setError] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [clip, setClip] = useState(null);
  const [muted, setMuted] = useState(false);
  const [facing, setFacing] = useState("user");
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const previewRef = useRef(null);
  const tickRef = useRef(null);
  const startRef = useRef(0);
  const objectUrlRef = useRef(null);
  const mountedRef = useRef(true);
  const facingRef = useRef(facing);
  const onAutoStopRef = useRef(onAutoStop);
  onAutoStopRef.current = onAutoStop;
  facingRef.current = facing;
  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
      }
    });
    streamRef.current = null;
  }, []);
  const clearTick = useCallback(() => {
    if (tickRef.current !== null) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);
  const attachPreview = useCallback((el) => {
    previewRef.current = el;
    if (!el) return;
    el.muted = true;
    el.playsInline = true;
    const stream = streamRef.current;
    if (stream && el.srcObject !== stream) {
      el.srcObject = stream;
      el.play().catch(() => {
      });
    }
  }, []);
  const acquire = useCallback(async (face) => {
    setError(null);
    setPhase("starting");
    setElapsed(0);
    if (!isRecordingSupported()) {
      setError("unsupported");
      setPhase("ready");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia(VIDEO_CONSTRAINTS(face));
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      stream.getVideoTracks().forEach((t) => {
        t.onended = () => {
          stopTracks();
          if (mountedRef.current) setPhase("ready");
        };
      });
      attachPreview(previewRef.current);
      setPhase("ready");
    } catch (e) {
      const name = e?.name || "";
      if (name === "NotAllowedError" || name === "SecurityError") setError("denied");
      else if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") setError("nocamera");
      else if (name === "NotReadableError") setError("busy");
      else setError("failed");
      setPhase("ready");
    }
  }, [attachPreview, stopTracks]);
  const captureLivePoster = useCallback(() => {
    const video2 = previewRef.current;
    const stream = streamRef.current;
    if (!video2 || !stream || !video2.videoWidth) return "";
    try {
      const w = video2.videoWidth, h = video2.videoHeight;
      const max = 360;
      const scale = Math.min(1, max / Math.max(w, h));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return "";
      ctx.drawImage(video2, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.72);
    } catch {
      return "";
    }
  }, []);
  const stopRecording = useCallback(async (auto = false) => {
    const rec = recorderRef.current;
    if (!rec || rec.state === "inactive") return null;
    clearTick();
    const poster = captureLivePoster();
    const mime = baseMime(rec.mimeType || "video/webm");
    const blob = await new Promise((resolve) => {
      rec.onstop = () => resolve(new Blob(chunksRef.current, { type: mime }));
      try {
        rec.stop();
      } catch {
        resolve(new Blob(chunksRef.current, { type: mime }));
      }
    });
    recorderRef.current = null;
    stopTracks();
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    const url = URL.createObjectURL(blob);
    objectUrlRef.current = url;
    const info = await probeVideo(url, MAX_VIDEO_SECONDS);
    if (!mountedRef.current) {
      URL.revokeObjectURL(url);
      objectUrlRef.current = null;
      return null;
    }
    const result = { blob, url, mime, duration: info.duration, width: info.width, height: info.height, poster: poster || "" };
    setClip(result);
    setPhase("recorded");
    if (auto) onAutoStopRef.current?.(result);
    return result;
  }, [captureLivePoster, clearTick, stopTracks]);
  const record = useCallback(async () => {
    const stream = streamRef.current;
    const mime = pickRecorderMime();
    if (!stream || !mime) {
      setError("unsupported");
      return null;
    }
    chunksRef.current = [];
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 16e5, audioBitsPerSecond: 128e3 });
    rec.ondataavailable = (e) => {
      if (e.data?.size) chunksRef.current.push(e.data);
    };
    recorderRef.current = rec;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = !muted;
    });
    setElapsed(0);
    setPhase("recording");
    startRef.current = Date.now();
    rec.start(250);
    clearTick();
    tickRef.current = window.setInterval(() => {
      const sec = (Date.now() - startRef.current) / 1e3;
      setElapsed(Math.min(sec, MAX_VIDEO_SECONDS));
      if (sec >= MAX_VIDEO_SECONDS) void stopRecording(true);
    }, 100);
    return rec;
  }, [clearTick, muted, stopRecording]);
  const retake = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setClip(null);
    setElapsed(0);
    setPhase("starting");
    void acquire(facingRef.current);
  }, [acquire]);
  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      streamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
      return next;
    });
  }, []);
  const flipCamera = useCallback(() => {
    const next = facingRef.current === "user" ? "environment" : "user";
    setFacing(next);
    if (phase === "recording") {
      void stopRecording(false);
      return;
    }
    void acquire(next);
  }, [acquire, phase, stopRecording]);
  const close = useCallback(() => {
    clearTick();
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.onstop = null;
        rec.stop();
      } catch {
      }
    }
    recorderRef.current = null;
    stopTracks();
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setClip(null);
    setElapsed(0);
  }, [clearTick, stopTracks]);
  const restart = useCallback(() => void acquire(facingRef.current), [acquire]);
  useEffect(() => {
    mountedRef.current = true;
    void acquire(facingRef.current);
    return () => {
      mountedRef.current = false;
    };
  }, [acquire]);
  useEffect(() => () => {
    clearTick();
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.onstop = null;
        rec.stop();
      } catch {
      }
    }
    stopTracks();
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
  }, [clearTick, stopTracks]);
  return { phase, error, elapsed, clip, muted, facing, attachPreview, record, stopRecording, retake, restart, toggleMute, flipCamera, close, setError };
}
const RING_R = 30;
const RING_C = 2 * Math.PI * RING_R;
function VideoRecorderModal({ open, onClose, onSend }) {
  const { t } = useI18n();
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(null);
  const sentRef = useRef(false);
  const rec = useVideoRecorder({ onAutoStop: (clip2) => void send(clip2) });
  useEffect(() => {
    sentRef.current = false;
    setSending(false);
    setSendError(null);
  }, []);
  if (!open) return null;
  const progress = Math.min(rec.elapsed / MAX_VIDEO_SECONDS, 1);
  const remaining = Math.max(0, MAX_VIDEO_SECONDS - rec.elapsed);
  const { phase, clip } = rec;
  async function send(video2) {
    if (sentRef.current) return;
    sentRef.current = true;
    setSending(true);
    setSendError(null);
    try {
      await onSend(video2);
    } catch (e) {
      sentRef.current = false;
      setSendError(e?.message || t("error"));
    } finally {
      setSending(false);
    }
  }
  return /* @__PURE__ */ jsx("div", { className: "modal-backdrop vrec-backdrop", onClick: phase === "recorded" ? void 0 : onClose, children: /* @__PURE__ */ jsxs("div", { className: "glass-panel modal vrec", onClick: (e) => e.stopPropagation(), role: "dialog", "aria-modal": "true", "aria-label": t("videoMessage"), children: [
    /* @__PURE__ */ jsxs("div", { className: "row gap-6 vrec-head", children: [
      /* @__PURE__ */ jsx("button", { className: "glass-btn", style: { padding: 10 }, onClick: onClose, "aria-label": t("cancel"), children: /* @__PURE__ */ jsx(Icon, { name: "close" }) }),
      /* @__PURE__ */ jsx("span", { className: "page-title", style: { fontSize: 17 }, children: t("videoMessage") }),
      /* @__PURE__ */ jsx("span", { className: "spacer" }),
      /* @__PURE__ */ jsx("button", { className: "glass-btn", style: { padding: 10 }, onClick: rec.flipCamera, "aria-label": t("flipCamera"), children: /* @__PURE__ */ jsx(Icon, { name: "flip" }) }),
      /* @__PURE__ */ jsx("button", { className: `glass-btn ${rec.muted ? "danger" : ""}`, style: { padding: 10 }, onClick: rec.toggleMute, "aria-label": rec.muted ? t("unmute") : t("mute"), children: /* @__PURE__ */ jsx(Icon, { name: rec.muted ? "micOff" : "mic" }) })
    ] }),
    /* @__PURE__ */ jsx("div", { className: "vrec-stage", children: /* @__PURE__ */ jsxs("div", { className: "vrec-frame", children: [
      clip ? /* @__PURE__ */ jsx("video", { className: "vrec-video", src: clip.url, poster: clip.poster || void 0, playsInline: true, controls: true }) : /* @__PURE__ */ jsxs(Fragment, { children: [
        /* @__PURE__ */ jsx("video", { className: "vrec-video", ref: rec.attachPreview, playsInline: true, muted: true }),
        /* @__PURE__ */ jsx("i", { className: "vrec-frame-ring", style: { ["--p"]: String(progress) } })
      ] }),
      !clip && phase === "recording" && /* @__PURE__ */ jsx("span", { className: "vrec-live-dot", "aria-hidden": "true" }),
      !clip && phase === "starting" && /* @__PURE__ */ jsx("span", { className: "vrec-hint", children: t("cameraStarting") })
    ] }) }),
    /* @__PURE__ */ jsxs("div", { className: "col gap-6 vrec-controls", children: [
      /* @__PURE__ */ jsx("div", { className: "row gap-6", style: { justifyContent: "center" }, children: clip ? /* @__PURE__ */ jsxs(Fragment, { children: [
        /* @__PURE__ */ jsx("button", { className: "glass-btn tap-target", style: { borderRadius: 999 }, onClick: rec.retake, "aria-label": t("retake"), children: /* @__PURE__ */ jsx(Icon, { name: "refresh" }) }),
        /* @__PURE__ */ jsx("button", { className: "glass-btn primary", style: { padding: "14px 22px", borderRadius: 999 }, onClick: () => void send(clip), disabled: sending, "aria-label": t("send"), children: sending ? t("sending") : /* @__PURE__ */ jsx(Icon, { name: "send", size: 20 }) })
      ] }) : phase === "recording" ? /* @__PURE__ */ jsx("button", { className: "vrec-stop", onClick: () => void rec.stopRecording(false), "aria-label": t("stopRecording"), children: /* @__PURE__ */ jsx("i", {}) }) : /* @__PURE__ */ jsxs("button", { className: "vrec-record", onClick: () => void rec.record(), disabled: phase === "starting", "aria-label": t("recordVideo"), children: [
        /* @__PURE__ */ jsxs("svg", { className: "vrec-progress", viewBox: "0 0 72 72", "aria-hidden": "true", children: [
          /* @__PURE__ */ jsx("circle", { className: "vrec-progress-track", cx: "36", cy: "36", r: RING_R }),
          /* @__PURE__ */ jsx("circle", { className: "vrec-progress-bar", cx: "36", cy: "36", r: RING_R, style: { strokeDasharray: RING_C, strokeDashoffset: RING_C * (1 - progress) } })
        ] }),
        /* @__PURE__ */ jsx("i", {})
      ] }) }),
      /* @__PURE__ */ jsx("div", { className: "vrec-timer", children: phase === "recording" ? /* @__PURE__ */ jsxs(Fragment, { children: [
        /* @__PURE__ */ jsx("b", { children: formatDuration(rec.elapsed) }),
        /* @__PURE__ */ jsxs("span", { children: [
          " · ",
          t("recordLeft"),
          " ",
          formatDuration(remaining)
        ] })
      ] }) : clip ? /* @__PURE__ */ jsx("span", { children: formatDuration(clip.duration) }) : /* @__PURE__ */ jsx("span", { children: t("recordHint") }) }),
      rec.error && /* @__PURE__ */ jsxs("div", { className: "vrec-error", children: [
        recorderError(rec.error, t),
        /* @__PURE__ */ jsx("button", { className: "text-sm", style: { color: "var(--accent)", marginLeft: 8 }, onClick: () => {
          rec.setError(null);
          rec.restart();
        }, children: t("retry") })
      ] }),
      sendError && /* @__PURE__ */ jsx("div", { className: "vrec-error", children: sendError })
    ] })
  ] }) });
}
function recorderError(err, t) {
  switch (err) {
    case "denied":
      return t("cameraDenied");
    case "nocamera":
      return t("cameraNotFound");
    case "busy":
      return t("cameraBusy");
    case "unsupported":
      return t("recorderUnsupported");
    default:
      return t("recorderFailed");
  }
}
function useAudioPlayer(src, initialDuration = 0) {
  const ref = useRef(null);
  const [state, setState] = useState({ playing: false, time: 0, duration: initialDuration, failed: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onTime = () => setState((s) => ({ ...s, time: el.currentTime }));
    const onMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) setState((s) => ({ ...s, duration: el.duration }));
    };
    const onPlay = () => setState((s) => ({ ...s, playing: true, failed: false }));
    const onPause = () => setState((s) => ({ ...s, playing: false }));
    const onEnd = () => setState((s) => ({ ...s, playing: false, time: 0 }));
    const onError = () => setState((s) => ({ ...s, playing: false, failed: true }));
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("durationchange", onMeta);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onEnd);
    el.addEventListener("error", onError);
    return () => {
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("durationchange", onMeta);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onEnd);
      el.removeEventListener("error", onError);
    };
  }, []);
  const play = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.play().catch(() => setState((s) => ({ ...s, failed: true, playing: false })));
  }, []);
  const toggle = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (el.paused) play();
    else el.pause();
  }, [play]);
  const seek = useCallback((seconds) => {
    const el = ref.current;
    if (!el) return;
    try {
      el.currentTime = Math.max(0, Math.min(seconds, Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds));
      setState((s) => ({ ...s, time: el.currentTime }));
    } catch {
    }
  }, []);
  useEffect(() => {
    setState((s) => ({ ...s, duration: initialDuration || s.duration, time: 0, playing: false, failed: false }));
  }, [src, initialDuration]);
  return { ref, ...state, play, toggle, seek };
}
function Waveform({ waveform, progress = 0, onSeek, bars, className, label }) {
  const ref = useRef(null);
  const dragging = useRef(false);
  const target = bars || 40;
  const data = useMemo(
    () => waveform.length ? resampleWaveform(waveform, target) : Array.from({ length: target }, () => 0.08),
    [waveform, target]
  );
  const ratio = Math.max(0, Math.min(1, progress));
  const seekFrom = useCallback((clientX) => {
    const el = ref.current;
    if (!el || !onSeek) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    onSeek(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)));
  }, [onSeek]);
  return /* @__PURE__ */ jsx(
    "div",
    {
      ref,
      className: cn("waveform", onSeek && "waveform-interactive", className),
      role: onSeek ? "slider" : void 0,
      tabIndex: onSeek ? 0 : void 0,
      "aria-label": label,
      "aria-valuemin": onSeek ? 0 : void 0,
      "aria-valuemax": onSeek ? 100 : void 0,
      "aria-valuenow": onSeek ? Math.round(ratio * 100) : void 0,
      onPointerDown: (e) => {
        if (!onSeek) return;
        e.preventDefault();
        e.stopPropagation();
        dragging.current = true;
        try {
          ref.current?.setPointerCapture(e.pointerId);
        } catch {
        }
        seekFrom(e.clientX);
      },
      onPointerMove: (e) => {
        if (dragging.current) seekFrom(e.clientX);
      },
      onPointerUp: () => {
        dragging.current = false;
      },
      onPointerCancel: () => {
        dragging.current = false;
      },
      onLostPointerCapture: () => {
        dragging.current = false;
      },
      onKeyDown: (e) => {
        if (!onSeek) return;
        const step = e.shiftKey ? 0.2 : 0.05;
        if (e.key === "ArrowRight") {
          e.preventDefault();
          onSeek(Math.min(1, ratio + step));
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          onSeek(Math.max(0, ratio - step));
        }
      },
      children: data.map((level, i) => {
        const filled = (i + 0.5) / data.length <= ratio;
        return /* @__PURE__ */ jsx("i", { className: cn("waveform-bar", filled && "filled"), style: { height: `${Math.max(8, level * 100)}%` } }, i);
      })
    }
  );
}
function VoiceMessageBubble({ voice, out, meta }) {
  const { t } = useI18n();
  const player = useAudioPlayer(voice.voiceUrl, voice.duration);
  const [playedOnce, setPlayedOnce] = useState(false);
  useEffect(() => {
    if (player.playing) setPlayedOnce(true);
  }, [player.playing]);
  const total = player.duration || voice.duration || 0;
  const time = player.playing || playedOnce ? player.time : 0;
  return /* @__PURE__ */ jsxs("div", { className: `voice ${out ? "out" : "in"}`, children: [
    /* @__PURE__ */ jsx(
      "button",
      {
        className: "voice-btn",
        onClick: player.toggle,
        "aria-label": player.playing ? t("pause") : t("play"),
        disabled: player.failed,
        children: /* @__PURE__ */ jsx(Icon, { name: player.playing ? "pause" : "play", size: 18 })
      }
    ),
    /* @__PURE__ */ jsxs("div", { className: "voice-body", children: [
      /* @__PURE__ */ jsx(
        Waveform,
        {
          waveform: voice.waveform,
          progress: total ? time / total : 0,
          onSeek: (ratio) => player.seek(ratio * total),
          label: t("seek"),
          className: "voice-wave"
        }
      ),
      /* @__PURE__ */ jsxs("div", { className: "voice-meta", children: [
        /* @__PURE__ */ jsx("span", { className: "voice-time", children: player.failed ? t("audioUnavailable") : formatDuration(player.playing ? player.time : playedOnce ? player.time : total) }),
        /* @__PURE__ */ jsx("span", { className: "voice-dot", children: "·" }),
        /* @__PURE__ */ jsx("span", { children: formatFileSize(voice.size) }),
        meta && /* @__PURE__ */ jsxs(Fragment, { children: [
          " ",
          /* @__PURE__ */ jsx("span", { className: "voice-dot", children: "·" }),
          meta
        ] })
      ] })
    ] }),
    /* @__PURE__ */ jsx("audio", { ref: player.ref, src: voice.voiceUrl, preload: "none" })
  ] });
}
const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg", ""];
function pickVoiceMime() {
  if (typeof MediaRecorder === "undefined") return "";
  for (const mime of MIME_CANDIDATES) {
    if (!mime) return "";
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
    }
  }
  return "";
}
const isVoiceRecordingSupported = () => typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
function probeAudioDuration(src, timeout = 4e3) {
  return new Promise((resolve) => {
    const el = document.createElement("audio");
    el.preload = "metadata";
    probeElementDuration(el, timeout).then(resolve);
    el.src = src;
  });
}
function useVoiceRecorder({ maxSeconds = MAX_VOICE_SECONDS } = {}) {
  const [phase, setPhase] = useState("idle");
  const [error, setError] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [clip, setClip] = useState(null);
  const [levels, setLevels] = useState([]);
  const streamRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const levelsRef = useRef([]);
  const urlRef = useRef(null);
  const tickRef = useRef(null);
  const sampleRef = useRef(null);
  const startRef = useRef(0);
  const mountedRef = useRef(true);
  const audioCtxRef = useRef(null);
  const clearTimers = useCallback(() => {
    if (tickRef.current !== null) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }
    if (sampleRef.current !== null) {
      window.clearInterval(sampleRef.current);
      sampleRef.current = null;
    }
  }, []);
  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
      }
    });
    streamRef.current = null;
  }, []);
  const closeAudioCtx = useCallback(() => {
    audioCtxRef.current?.close().catch(() => {
    });
    audioCtxRef.current = null;
  }, []);
  const startSampling = useCallback((stream) => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      if (ctx.state === "suspended") ctx.resume().catch(() => {
      });
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      audioCtxRef.current = ctx;
      const buf = new Uint8Array(analyser.frequencyBinCount);
      sampleRef.current = window.setInterval(() => {
        analyser.getByteTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = Math.abs(buf[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        levelsRef.current.push(Math.min(1, peak));
      }, 60);
    } catch {
    }
  }, []);
  const start = useCallback(async () => {
    if (!isVoiceRecordingSupported()) {
      setError("unsupported");
      return null;
    }
    setError(null);
    setLevels([]);
    levelsRef.current = [];
    setElapsed(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return null;
      }
      streamRef.current = stream;
      startSampling(stream);
      const mime = pickVoiceMime();
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128e3 } : void 0);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data?.size) chunksRef.current.push(e.data);
      };
      recorderRef.current = rec;
      setPhase("recording");
      startRef.current = Date.now();
      rec.start(250);
      clearTimers();
      tickRef.current = window.setInterval(() => {
        const sec = (Date.now() - startRef.current) / 1e3;
        setElapsed(Math.min(sec, maxSeconds));
        if (sec >= maxSeconds) void stop();
      }, 100);
      return rec;
    } catch (e) {
      const name = e?.name || "";
      if (name === "NotAllowedError" || name === "SecurityError") setError("denied");
      else if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") setError("noaudio");
      else if (name === "NotReadableError") setError("busy");
      else setError("failed");
      setPhase("idle");
      return null;
    }
  }, [clearTimers, maxSeconds, startSampling]);
  const stop = useCallback(async () => {
    const rec = recorderRef.current;
    if (!rec || rec.state === "inactive") return null;
    clearTimers();
    const mime = rec.mimeType ? rec.mimeType.split(";")[0] : "audio/webm";
    const blob = await new Promise((resolve) => {
      rec.onstop = () => resolve(new Blob(chunksRef.current, { type: mime || "audio/webm" }));
      try {
        rec.stop();
      } catch {
        resolve(new Blob(chunksRef.current, { type: mime || "audio/webm" }));
      }
    });
    recorderRef.current = null;
    closeAudioCtx();
    releaseStream();
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    const url = URL.createObjectURL(blob);
    urlRef.current = url;
    const duration = await probeAudioDuration(url);
    if (!mountedRef.current) {
      URL.revokeObjectURL(url);
      urlRef.current = null;
      return null;
    }
    const result = {
      blob,
      url,
      mime: mime || "audio/webm",
      duration: duration > 0 ? Math.round(duration * 10) / 10 : Math.max(0.1, Math.round((Date.now() - startRef.current) / 100) / 10),
      waveform: normalizeWaveform(levelsRef.current),
      size: blob.size
    };
    setLevels(result.waveform);
    setClip(result);
    setPhase("recorded");
    return result;
  }, [clearTimers, closeAudioCtx, releaseStream]);
  const cancel = useCallback(() => {
    clearTimers();
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.onstop = null;
        rec.stop();
      } catch {
      }
    }
    recorderRef.current = null;
    closeAudioCtx();
    releaseStream();
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setClip(null);
    setLevels([]);
    levelsRef.current = [];
    setElapsed(0);
    setPhase("idle");
  }, [clearTimers, closeAudioCtx, releaseStream]);
  const reset = useCallback(() => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setClip(null);
    setLevels([]);
    levelsRef.current = [];
    setElapsed(0);
    setPhase("idle");
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
      const rec = recorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.onstop = null;
          rec.stop();
        } catch {
        }
      }
      closeAudioCtx();
      releaseStream();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, [clearTimers, closeAudioCtx, releaseStream]);
  return { phase, error, elapsed, clip, levels, start, stop, cancel, reset, setError };
}
function VoicePreview({ clip }) {
  const { t } = useI18n();
  const player = useAudioPlayer(clip.url, clip.duration);
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("button", { className: "voice-play", onClick: player.toggle, disabled: player.failed, "aria-label": player.playing ? t("pause") : t("play"), children: /* @__PURE__ */ jsx(Icon, { name: player.playing ? "pause" : "play", size: 24 }) }),
    /* @__PURE__ */ jsxs("div", { className: "voice-stage-body", children: [
      /* @__PURE__ */ jsx(
        Waveform,
        {
          waveform: clip.waveform,
          progress: player.duration ? player.time / player.duration : 0,
          onSeek: (ratio) => player.seek(ratio * player.duration),
          bars: 56,
          label: t("seek"),
          className: "voice-stage-wave"
        }
      ),
      /* @__PURE__ */ jsxs("div", { className: "voice-stage-meta", children: [
        /* @__PURE__ */ jsx("span", { className: "voice-timer", children: formatDuration(player.failed ? clip.duration : player.playing || player.time > 0 ? player.time : clip.duration) }),
        player.failed && /* @__PURE__ */ jsx("span", { className: "text-faint", children: t("audioUnavailable") })
      ] })
    ] }),
    /* @__PURE__ */ jsx("audio", { ref: player.ref, src: clip.url, preload: "none" })
  ] });
}
const FLAT_WAVEFORM = new Array(48).fill(0.06);
function VoiceRecorderModal({ open, onClose, onSend }) {
  const { t } = useI18n();
  const rec = useVoiceRecorder({ maxSeconds: MAX_VOICE_SECONDS });
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(null);
  const clip = rec.clip;
  useEffect(() => {
    if (!open) rec.cancel();
  }, [open]);
  if (!open) return null;
  const recording = rec.phase === "recording";
  async function send() {
    if (!clip || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await onSend(clip);
    } catch (e) {
      setSendError(e?.message || t("sendFailed"));
    } finally {
      setSending(false);
    }
  }
  function discard() {
    rec.reset();
    onClose();
  }
  function cancelRecording() {
    rec.cancel();
    onClose();
  }
  return /* @__PURE__ */ jsx("div", { className: "modal-backdrop voice-backdrop", onClick: recording ? void 0 : discard, children: /* @__PURE__ */ jsxs("div", { className: "glass-panel modal voice-rec", onClick: (e) => e.stopPropagation(), role: "dialog", "aria-modal": "true", "aria-label": t("voiceMessage"), children: [
    /* @__PURE__ */ jsxs("div", { className: "row gap-6 vrec-head", children: [
      /* @__PURE__ */ jsx("button", { className: "glass-btn", style: { padding: 10 }, onClick: recording ? cancelRecording : discard, "aria-label": t("cancel"), children: /* @__PURE__ */ jsx(Icon, { name: "close" }) }),
      /* @__PURE__ */ jsx("span", { className: "page-title", style: { fontSize: 17 }, children: t("voiceMessage") }),
      /* @__PURE__ */ jsx("span", { className: "spacer" }),
      clip && /* @__PURE__ */ jsx("span", { className: "text-faint", children: t("preview") })
    ] }),
    /* @__PURE__ */ jsx("div", { className: `voice-stage ${recording ? "recording" : ""}`, children: clip ? /* @__PURE__ */ jsx(VoicePreview, { clip }) : /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("span", { className: "voice-live-dot", "aria-hidden": "true" }),
      /* @__PURE__ */ jsxs("div", { className: "voice-stage-body", children: [
        /* @__PURE__ */ jsx(Waveform, { waveform: rec.levels.length ? rec.levels : FLAT_WAVEFORM, bars: 56, className: "voice-stage-wave live" }),
        /* @__PURE__ */ jsxs("div", { className: "voice-stage-meta", children: [
          /* @__PURE__ */ jsx("span", { className: "voice-timer", children: formatDuration(rec.elapsed) }),
          /* @__PURE__ */ jsx("span", { className: "text-faint", children: recording ? t("recordAnyLength") : t("tapToRecord") })
        ] })
      ] })
    ] }) }),
    rec.error && /* @__PURE__ */ jsx("div", { className: "vrec-error", children: voiceError(rec.error, t) }),
    sendError && /* @__PURE__ */ jsx("div", { className: "vrec-error", children: sendError }),
    /* @__PURE__ */ jsx("div", { className: "row gap-6 voice-actions", children: clip ? /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsxs("button", { className: "glass-btn danger tap-target", style: { borderRadius: 999, flex: 1 }, onClick: discard, "aria-label": t("discard"), children: [
        /* @__PURE__ */ jsx(Icon, { name: "trash", size: 18 }),
        " ",
        t("discard")
      ] }),
      /* @__PURE__ */ jsx("button", { className: "glass-btn primary tap-target", style: { borderRadius: 999, flex: 2 }, onClick: () => void send(), disabled: sending, "aria-label": t("send"), children: sending ? t("sending") : /* @__PURE__ */ jsxs(Fragment, { children: [
        /* @__PURE__ */ jsx(Icon, { name: "send", size: 18 }),
        " ",
        t("send")
      ] }) })
    ] }) : recording ? /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsx("button", { className: "glass-btn tap-target", style: { borderRadius: 999, flex: 1 }, onClick: cancelRecording, "aria-label": t("discard"), children: /* @__PURE__ */ jsx(Icon, { name: "trash", size: 18 }) }),
      /* @__PURE__ */ jsxs("button", { className: "glass-btn primary tap-target", style: { borderRadius: 999, flex: 2 }, onClick: () => void rec.stop(), "aria-label": t("stopRecording"), children: [
        /* @__PURE__ */ jsx(Icon, { name: "pause", size: 18 }),
        " ",
        t("stopRecording")
      ] })
    ] }) : /* @__PURE__ */ jsx("button", { className: "voice-record-btn", onClick: () => void rec.start(), disabled: !!rec.error, "aria-label": t("recordVoice"), children: /* @__PURE__ */ jsx(Icon, { name: "mic", size: 30 }) }) })
  ] }) });
}
function voiceError(err, t) {
  switch (err) {
    case "denied":
      return t("micDenied");
    case "noaudio":
      return t("micNotFound");
    case "busy":
      return t("micBusy");
    case "unsupported":
      return t("recorderUnsupported");
    default:
      return t("recorderFailed");
  }
}
function FileAttachment({ files }) {
  const { t } = useI18n();
  if (!files.length) return null;
  return /* @__PURE__ */ jsx("div", { className: "files", children: files.map((f) => /* @__PURE__ */ jsxs("a", { className: "file-card", href: f.url, download: f.name, target: "_blank", rel: "noreferrer", title: t("download"), children: [
    /* @__PURE__ */ jsx("span", { className: "file-icon", children: /* @__PURE__ */ jsx(Icon, { name: "file", size: 20 }) }),
    /* @__PURE__ */ jsxs("span", { className: "file-info", children: [
      /* @__PURE__ */ jsx("span", { className: "file-name", children: f.name }),
      /* @__PURE__ */ jsxs("span", { className: "file-size", children: [
        f.mime?.split("/")[1]?.toUpperCase() || fileExt(f.name).toUpperCase() || t("file"),
        " · ",
        formatFileSize(f.size)
      ] })
    ] }),
    /* @__PURE__ */ jsx("span", { className: "file-download", children: /* @__PURE__ */ jsx(Icon, { name: "download", size: 17 }) })
  ] }, f.url)) });
}
function ImageAttachment({ files, onOpen }) {
  const { t } = useI18n();
  const images = files.filter(isImageMedia);
  if (!images.length) return null;
  return /* @__PURE__ */ jsx("div", { className: `images count-${Math.min(images.length, 3)}`, children: images.slice(0, 3).map((f, i) => /* @__PURE__ */ jsxs("button", { className: "image-thumb", onClick: () => onOpen(i), "aria-label": t("openPhoto"), children: [
    /* @__PURE__ */ jsx("img", { src: f.url, alt: f.name, loading: "lazy" }),
    i === 2 && images.length > 3 && /* @__PURE__ */ jsxs("span", { className: "image-more", children: [
      "+",
      images.length - 3
    ] })
  ] }, f.url)) });
}
function ImageLightbox({ images, index, onClose, onIndex }) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setLoaded(false);
  }, [index]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onIndex((index + 1) % images.length);
      if (e.key === "ArrowLeft") onIndex((index - 1 + images.length) % images.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, images.length, onClose, onIndex]);
  const current = images[index];
  if (!current) return null;
  return /* @__PURE__ */ jsxs("div", { className: "lightbox", onClick: onClose, role: "dialog", "aria-modal": "true", "aria-label": t("openPhoto"), children: [
    /* @__PURE__ */ jsxs("div", { className: "lightbox-top", onClick: (e) => e.stopPropagation(), children: [
      /* @__PURE__ */ jsx("span", { className: "page-title", style: { fontSize: 15 }, children: current.name }),
      /* @__PURE__ */ jsx("span", { className: "spacer" }),
      /* @__PURE__ */ jsx("a", { className: "glass-btn", style: { padding: 10 }, href: current.url, download: current.name, "aria-label": t("download"), children: /* @__PURE__ */ jsx(Icon, { name: "download" }) }),
      /* @__PURE__ */ jsx("button", { className: "glass-btn", style: { padding: 10 }, onClick: onClose, "aria-label": t("cancel"), children: /* @__PURE__ */ jsx(Icon, { name: "close" }) })
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "lightbox-stage", onClick: (e) => e.stopPropagation(), children: [
      images.length > 1 && /* @__PURE__ */ jsx("button", { className: "lightbox-nav prev", onClick: () => onIndex((index - 1 + images.length) % images.length), "aria-label": t("prev"), children: /* @__PURE__ */ jsx(Icon, { name: "chevronLeft", size: 26 }) }),
      /* @__PURE__ */ jsx(
        "img",
        {
          src: current.url,
          alt: current.name,
          className: loaded ? "loaded" : "",
          onLoad: () => setLoaded(true)
        },
        current.url
      ),
      images.length > 1 && /* @__PURE__ */ jsx("button", { className: "lightbox-nav next", onClick: () => onIndex((index + 1) % images.length), "aria-label": t("next"), children: /* @__PURE__ */ jsx(Icon, { name: "chevronRight", size: 26 }) })
    ] }),
    /* @__PURE__ */ jsx("div", { className: "lightbox-bottom", onClick: (e) => e.stopPropagation(), children: images.length > 1 ? `${index + 1} / ${images.length}` : "" })
  ] });
}
let socket = null;
const WS_PATH = "/ws";
async function getSocketAsync() {
  if (socket) return socket;
  const { io } = await import("socket.io-client");
  socket = io({
    path: WS_PATH,
    transports: ["websocket", "polling"],
    // auth-функция вызывается перед каждой попыткой подключения, поэтому после
    // ротации access-токена переподключение уйдёт со свежим токеном, а не с устаревшим
    auth: (cb) => cb({ token: readToken(SESSION_KEYS.access) || "" }),
    reconnectionDelay: 800
  });
  return socket;
}
function getSocket() {
  return socket;
}
const useCallStore = create((set) => ({
  state: "idle",
  type: null,
  chatId: null,
  peerId: null,
  peerName: null,
  localStream: null,
  remoteStream: null,
  incomingOffer: null,
  isMuted: false,
  isCameraOff: false,
  error: null,
  setState: (state) => set({ state }),
  setType: (type) => set({ type }),
  setPeer: (peerId, peerName) => set({ peerId, peerName }),
  setChatId: (chatId) => set({ chatId }),
  setStreams: (localStream, remoteStream) => set({ localStream, remoteStream }),
  setIncomingOffer: (incomingOffer) => set({ incomingOffer }),
  setMuted: (isMuted) => set({ isMuted }),
  setCameraOff: (isCameraOff) => set({ isCameraOff }),
  setError: (error) => set({ error }),
  reset: () => set({ state: "idle", type: null, chatId: null, peerId: null, peerName: null, localStream: null, remoteStream: null, incomingOffer: null, isMuted: false, isCameraOff: false, error: null })
}));
const STUN_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }, { urls: "stun:stun2.l.google.com:19302" }];
let incomingPc = null;
let incomingStream = null;
async function acceptIncomingCall() {
  const offer = useCallStore.getState().incomingOffer;
  if (!offer) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia(offer.callType === "video" ? { audio: true, video: { width: 1280, height: 720 } } : { audio: true, video: false });
    const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS });
    incomingPc = pc;
    incomingStream = stream;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    pc.onicecandidate = (ev) => {
      if (ev.candidate) getSocket()?.emit("call:ice-candidate", { to: offer.from, chatId: offer.chatId, candidate: ev.candidate });
    };
    pc.ontrack = (ev) => useCallStore.getState().setStreams(stream, ev.streams[0]);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") useCallStore.getState().setState("active");
      if (["failed", "closed", "disconnected"].includes(pc.connectionState)) useCallStore.getState().setError("callFailed");
    };
    await pc.setRemoteDescription(offer.offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    (await getSocketAsync()).emit("call:answer", { to: offer.from, chatId: offer.chatId, answer });
    useCallStore.getState().setStreams(stream, null);
    useCallStore.getState().setIncomingOffer(null);
    useCallStore.getState().setState("active");
    return true;
  } catch {
    cleanupIncomingCall();
    useCallStore.getState().setError("callPermissionDenied");
    useCallStore.getState().setState("failed");
    return false;
  }
}
async function addIncomingIce(candidate) {
  try {
    if (incomingPc) await incomingPc.addIceCandidate(candidate);
  } catch {
  }
}
function cleanupIncomingCall() {
  incomingPc?.close();
  incomingPc = null;
  incomingStream?.getTracks().forEach((t) => t.stop());
  incomingStream = null;
}
function useWebSocket() {
  const { appendMessage, replaceMessage, removeMessage, updateChat, setTyping } = useChatStore.getState();
  const { state, setState, setType, setPeer, setChatId, setStreams, setIncomingOffer, setError, reset } = useCallStore();
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  useSocketStartMediaStream("audio");
  useSocketStartMediaStream("video");
  useEffect(() => {
    let disposed = false;
    const handlers = [
      ["message:new", (e) => {
        if (!e?.message) return;
        appendMessage(e.message);
        const msg = e.message;
        const parts = mediaPreviewParts(msg);
        updateChat({
          id: e.chatId,
          lastMessageId: msg.id,
          lastMessageText: String(msg.text || "").slice(0, 200),
          lastMessageType: msg.type || "text",
          lastMessageLabel: parts?.label ?? null,
          lastMessageDetail: parts?.detail ?? null,
          lastMessageIsService: msg.type && msg.type !== "text" ? String(msg.text || "").trim() ? false : true : null,
          lastMessageAt: msg.createdAt,
          lastMessageSenderId: msg.senderId
        });
        const me = useAuthStore.getState().user?.id;
        if (me && msg.senderId && msg.senderId !== me && e.chatId !== useChatStore.getState().activeChatId) {
          useChatStore.setState((s) => ({ chats: s.chats.map((c) => c.id === e.chatId ? { ...c, unreadCount: (c.unreadCount || 0) + 1 } : c) }));
        }
      }],
      ["message:updated", (e) => {
        if (!e?.message) return;
        replaceMessage(e.message);
      }],
      ["message:deleted", (e) => removeMessage(e.messageId, e.mode)],
      ["chat:updated", (e) => {
        if (e?.chat) updateChat(e.chat);
      }],
      ["typing:start", (e) => setTyping(e.chatId, e.userId, "…")],
      ["typing:stop", (e) => setTyping(e.chatId, "", void 0)],
      // Звонки: сигнализация через WebSocket
      ["call:offer", (e) => {
        if (state !== "idle") {
          getSocket()?.emit("call:busy", { to: e.from, chatId: e.chatId });
          return;
        }
        setType(e.callType);
        setPeer(e.from, e.fromName);
        setChatId(e.chatId);
        setIncomingOffer(e);
        setState("incoming");
      }],
      ["call:answer", async (e) => {
        const pc = pcRef.current;
        if (!pc) return;
        try {
          await pc.setRemoteDescription(e.answer);
          setState("active");
        } catch (err) {
          setError("callFailed");
          setState("failed");
        }
      }],
      ["call:ice-candidate", async (e) => {
        try {
          await addIncomingIce(e.candidate);
          const pc = pcRef.current;
          if (pc) await pc.addIceCandidate(e.candidate);
        } catch {
        }
      }],
      ["call:end", (e) => {
        setState("ended");
        pcRef.current?.close();
        pcRef.current = null;
        localStreamRef.current?.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
        setStreams(null, null);
        reset();
      }],
      ["call:reject", () => {
        setState("idle");
        pcRef.current?.close();
        pcRef.current = null;
        localStreamRef.current?.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
        setStreams(null, null);
        reset();
      }],
      ["call:busy", () => {
        setError("callBusy");
        setState("failed");
        pcRef.current?.close();
        pcRef.current = null;
        reset();
      }]
    ];
    getSocketAsync().then((s) => {
      if (disposed) return;
      s.connect();
      handlers.forEach(([ev, fn]) => s.on(ev, fn));
    });
    return () => {
      disposed = true;
      pcRef.current?.close();
    };
  }, [state, setState, setType, setPeer, setStreams, setIncomingOffer, setChatId, setError, reset]);
}
function useSocketJoinChat(chatId) {
  useEffect(() => {
    if (!chatId) return;
    void getSocketAsync().then((s) => s.emit("chat:join", { chatId }));
  }, [chatId]);
}
function useSocketSendTyping(chatId) {
  return (typing) => {
    if (!chatId) return;
    void getSocketAsync().then((s) => s.emit(typing ? "typing:start" : "typing:stop", { chatId }));
  };
}
function useSocketStartMediaStream(callType) {
  return useCallback(async () => {
    const constraints = callType === "video" ? { audio: true, video: { width: 1280, height: 720 } } : { audio: true, video: false };
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      return null;
    }
  }, [callType]);
}
function useCall({ chatId, peerId, peerName, onCallEnded }) {
  const { state, type, isMuted, isCameraOff, localStream, remoteStream, error, setState, setType, setPeer, setChatId, setStreams, setMuted, setCameraOff, setError, reset, incomingOffer, setIncomingOffer } = useCallStore();
  const user = useAuthStore.getState().user;
  const startMedia = useSocketStartMediaStream(type === "video" ? "video" : "audio");
  const timerRef = useRef(null);
  const stateRef = useRef(state);
  const pcRef = useRef(null);
  stateRef.current = state;
  const clearNoAnswerTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  useEffect(() => {
    if (state === "active" || state === "failed" || state === "ended" || state === "idle") clearNoAnswerTimer();
  }, [state, clearNoAnswerTimer]);
  useEffect(() => {
    return () => {
      clearNoAnswerTimer();
      pcRef.current?.close();
      pcRef.current = null;
    };
  }, [clearNoAnswerTimer]);
  const startCall = useCallback(async (callType) => {
    if (!user) return;
    clearNoAnswerTimer();
    setType(callType);
    setChatId(chatId);
    setState("outgoing");
    setPeer(peerId, peerName);
    try {
      const stream = await startMedia();
      if (!stream) {
        setError("callPermissionDenied");
        setState("failed");
        return;
      }
      setStreams(stream, null);
      const socket2 = await getSocketAsync();
      const pc = new RTCPeerConnection({ iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun2.l.google.com:19302" }
      ] });
      pcRef.current = pc;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      pc.onicecandidate = (e) => {
        if (e.candidate) socket2.emit("call:ice-candidate", { to: peerId, chatId, candidate: e.candidate });
      };
      pc.ontrack = (e) => {
        clearNoAnswerTimer();
        setStreams(stream, e.streams[0]);
        setState("active");
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          clearNoAnswerTimer();
          setState("active");
        } else if (pc.connectionState === "failed" || pc.connectionState === "closed" || pc.connectionState === "disconnected") {
          clearNoAnswerTimer();
          setError("callFailed");
          setState("failed");
          onCallEnded?.();
        }
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket2.emit("call:offer", { to: peerId, chatId, offer, callType });
      timerRef.current = setTimeout(() => {
        if (stateRef.current === "outgoing") {
          setError("callNoAnswer");
          setState("failed");
          pc.close();
          onCallEnded?.();
        }
      }, 3e4);
    } catch (err) {
      clearNoAnswerTimer();
      setError("callFailed");
      setState("failed");
    }
  }, [user, peerId, peerName, chatId, startMedia, setType, setChatId, setState, setPeer, setStreams, setError, clearNoAnswerTimer, onCallEnded]);
  const acceptCall = useCallback(async () => {
    if (!user || !incomingOffer) return;
    clearNoAnswerTimer();
    await acceptIncomingCall();
  }, [user, incomingOffer, clearNoAnswerTimer]);
  const endCall = useCallback(() => {
    clearNoAnswerTimer();
    const socket2 = getSocket();
    if (socket2) socket2.emit("call:end", { to: peerId, chatId });
    setState("ended");
    reset();
  }, [peerId, chatId, setState, reset, clearNoAnswerTimer, onCallEnded]);
  const rejectCall = useCallback(() => {
    clearNoAnswerTimer();
    const socket2 = getSocket();
    if (socket2) socket2.emit("call:reject", { to: peerId, chatId });
    cleanupIncomingCall();
    setIncomingOffer(null);
    setState("idle");
    reset();
  }, [peerId, chatId, setState, reset, clearNoAnswerTimer]);
  const toggleMute = useCallback(() => {
    const next = !isMuted;
    setMuted(next);
    localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  }, [isMuted, setMuted, localStream]);
  const toggleCamera = useCallback(() => {
    const next = !isCameraOff;
    setCameraOff(next);
    localStream?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  }, [isCameraOff, setCameraOff, localStream]);
  return {
    state,
    type,
    isMuted,
    isCameraOff,
    localStream,
    remoteStream,
    error,
    startCall,
    acceptCall,
    rejectCall,
    endCall,
    toggleMute,
    toggleCamera
  };
}
function CallButton({ chatId, peerId, peerName, callType, onCallStart }) {
  const { t } = useI18n();
  const label = callType === "video" ? t("callVideo") : t("callAudio");
  const icon = callType === "video" ? "video" : "phone";
  return /* @__PURE__ */ jsxs(GlassButton, { variant: "primary", onClick: () => onCallStart(), style: { padding: "8px 14px", gap: 6 }, children: [
    /* @__PURE__ */ jsx(Icon, { name: icon, size: 16 }),
    /* @__PURE__ */ jsx("span", { children: label })
  ] });
}
const DEFAULTS = {
  sendOnEnter: true,
  showTyping: true,
  autoDownload: "wifi",
  saveToGallery: false,
  fontSize: "medium",
  bubbleStretch: false,
  privacyLastSeen: "contacts",
  privacyProfilePhoto: "contacts",
  privacyPhoneNumber: "nobody",
  privacyMessages: "contacts",
  privacyGroups: "contacts",
  linkPreviews: true,
  glassFluidity: 1,
  dnd: false,
  soundNotifications: true,
  soundName: "default",
  chatWallpaper: "",
  accentColor: "#5b8cff",
  themeSchedule: { enabled: false, start: "22:00", end: "08:00" },
  lockPin: "",
  lockEnabled: false
};
function deepMerge(target, source) {
  const out = { ...target };
  for (const key of Object.keys(source || {})) {
    const srcVal = source[key];
    const tgtVal = target[key];
    if (srcVal && typeof srcVal === "object" && !Array.isArray(srcVal) && tgtVal && typeof tgtVal === "object" && !Array.isArray(tgtVal)) {
      out[key] = deepMerge(tgtVal, srcVal);
    } else {
      out[key] = srcVal;
    }
  }
  return out;
}
const useSettingsStore = create()(
  devtools(
    persist(
      (set, get) => ({
        settings: DEFAULTS,
        hydrated: false,
        load: (settings) => set((s) => ({ settings: deepMerge(s.settings, settings || {}), hydrated: true })),
        update: async (patch) => {
          const s = get();
          const prev = s.settings;
          const next = { ...prev, ...patch };
          set({ settings: next });
          try {
            await usersApi.updateSettings(patch);
            return;
          } catch (e) {
            set({ settings: prev });
            throw e;
          }
        }
      }),
      { name: "maxandra.settings", merge: (persisted, current) => deepMerge(current, persisted) }
    )
  )
);
function ChatPage() {
  const { id, login } = useParams();
  const { t, lang } = useI18n();
  const nav = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { messages: messages2, setActive, activeChatId, appendMessage, replaceMessage, removeMessage, loadMessages, typingUsers, members, setMembers, chats: chats2, resetUnread, reactions } = useChatStore();
  const sendTyping = useSocketSendTyping(activeChatId || void 0);
  useSocketJoinChat(activeChatId || void 0);
  const [text, setText] = useState("");
  const [chat, setChat] = useState(null);
  const [oldest, setOldest] = useState(null);
  const [oldestSeq, setOldestSeq] = useState(null);
  const [menuFor, setMenuFor] = useState(null);
  const [editing, setEditing] = useState(null);
  const [replyingTo, setReplyingTo] = useState(null);
  const [reactingFor, setReactingFor] = useState(null);
  const scrollRef = useRef(null);
  const typingTimer = useRef(null);
  const textRef = useRef("");
  const composerRef = useRef(null);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  useWebSocket();
  useEffect(() => {
    if (!activeChatId) return;
    const socket2 = getSocket();
    if (!socket2) return;
    socket2.on("message:reaction", (e) => {
      if (e.chatId !== activeChatId || !e.emoji) return;
      const state = useChatStore.getState();
      const byEmoji = { ...state.reactions[e.messageId] || {} };
      const cur = byEmoji[e.emoji] || { count: 0, mine: false };
      if (cur.mine) return;
      byEmoji[e.emoji] = { count: cur.count + 1, mine: false };
      useChatStore.setState((s) => ({ reactions: { ...s.reactions, [e.messageId]: byEmoji } }));
    });
    return () => {
      const s = getSocket();
      if (s) s.off("message:reaction");
    };
  }, [activeChatId]);
  const peer = login ? null : (members[activeChatId || ""] || []).find((m) => m.id !== user?.id);
  const peerId = peer?.id || null;
  const peerName = peer?.nickname || peer?.login || (chat?.type === "saved" ? t("saved") : "");
  const canCall = Boolean(peerId && chat?.type === "private");
  const settings = useSettingsStore((s) => s.settings);
  const call = useCall({ chatId: activeChatId || "", peerId: peerId || "", peerName, onCallEnded: () => {
  } });
  const audioCtxRef = useRef(null);
  const playSound = useCallback(() => {
    if (!settings.soundNotifications) return;
    try {
      const ctx = audioCtxRef.current || new (window.AudioContext || window.webkitAudioContext)();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = settings.soundName === "chime" ? "sine" : "square";
      osc.frequency.setValueAtTime(settings.soundName === "ding" ? 880 : settings.soundName === "chime" ? 660 : 440, ctx.currentTime);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(1e-3, ctx.currentTime + 0.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.2);
    } catch {
    }
  }, [settings.soundNotifications, settings.soundName]);
  const lastSoundMsgRef = useRef(null);
  useEffect(() => {
    if (!messages2.length) return;
    const last = messages2[messages2.length - 1];
    if (last && last.senderId !== user?.id && last.id !== lastSoundMsgRef.current) {
      lastSoundMsgRef.current = last.id;
      playSound();
    }
  }, [messages2.length, playSound, user]);
  useEffect(() => {
    if (login) {
      chatsApi.private(login).then((r) => nav(`/chats/${r.data.id}`, { replace: true })).catch(() => nav("/chats", { replace: true }));
      return;
    }
    if (!id) return;
    setActive(id);
    loadChat(id);
  }, [id, login]);
  const chatId = id || activeChatId;
  async function loadChat(chatId2) {
    try {
      const detail = await chatsApi.detail(chatId2);
      setChat(detail.data);
      setMembers(chatId2, detail.data.members || []);
      const pinned2 = detail.data.type === "group" ? await pinnedApi.list(chatId2).then((r) => r.data || []).catch(() => []) : [];
      setPinned(pinned2);
      setAutoDeleteSeconds(detail.data.autoDeleteAfter ?? null);
      const msgs = await loadMessages(chatId2);
      setOldest(msgs.length ? msgs[0].createdAt : null);
      setOldestSeq(msgs.length ? msgs[0].seq ?? null : null);
      const unreadBefore = useChatStore.getState().chats.find((c) => c.id === chatId2)?.unreadCount;
      messagesApi.markRead(chatId2).then(() => {
        const state = useChatStore.getState();
        const stillOpen = state.activeChatId === chatId2;
        const unchanged = state.chats.find((c) => c.id === chatId2)?.unreadCount === unreadBefore;
        if (stillOpen && unchanged) resetUnread(chatId2);
      }).catch(() => {
      });
      requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }));
    } catch {
      nav("/chats", { replace: true });
    }
  }
  useEffect(() => {
    textRef.current = text;
  }, [text]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !messages2.length) return;
    const isAtBottom = el.scrollHeight - el.scrollTop <= el.clientHeight + 40;
    if (isAtBottom) el.scrollTo({ top: el.scrollHeight, behavior: "auto" });
  }, [messages2.length]);
  useEffect(() => () => setActive(null), []);
  async function loadMore() {
    if (!chatId || !oldest || oldestSeq === null || oldestSeq === void 0) return;
    const before = oldest.includes(" ") ? (/* @__PURE__ */ new Date(oldest.replace(" ", "T") + "Z")).getTime().toString() : new Date(oldest).getTime().toString();
    const older = await loadMessages(chatId, before, oldestSeq);
    if (older.length) {
      setOldest(older[0].createdAt);
      setOldestSeq(older[0].seq ?? null);
    }
  }
  async function send() {
    const value = text.trim();
    if (!value || !chatId) return;
    setText("");
    sendTyping(false);
    const { data } = await messagesApi.send(chatId, value, void 0, void 0, void 0, replyingTo?.id || void 0, scheduleAt || void 0);
    appendMessage(data);
    setReplyingTo(null);
    setScheduleAt(null);
  }
  async function toggleReaction(messageId, emoji) {
    const myId = user?.id;
    if (!myId) return;
    const state = useChatStore.getState();
    const cur = state.reactions[messageId]?.[emoji];
    const mine = cur ? cur.mine : false;
    const prev = state.reactions[messageId];
    useChatStore.setState((s) => {
      const byEmoji = { ...s.reactions[messageId] || {} };
      if (mine) {
        if (byEmoji[emoji]) byEmoji[emoji] = { count: Math.max(0, byEmoji[emoji].count - 1), mine: false };
        else delete byEmoji[emoji];
      } else {
        byEmoji[emoji] = { count: (byEmoji[emoji]?.count || 0) + 1, mine: true };
      }
      if (Object.keys(byEmoji).length === 0) delete s.reactions[messageId];
      return { reactions: { ...s.reactions, [messageId]: byEmoji } };
    });
    try {
      if (mine) await messagesApi.unReaction(messageId);
      else await messagesApi.reaction(messageId, emoji);
    } catch {
      useChatStore.setState({ reactions: prev ? { ...state.reactions, [messageId]: prev } : state.reactions });
    }
  }
  async function setMessageExpire(messageId) {
    if (!chatId) return;
    const days = window.prompt(t("secretExpirePrompt") || "Через сколько удалить? (час|день|неделя)", "час");
    if (!days) return;
    const multipliers = { час: 3600, день: 86400, неделя: 604800 };
    const sec = multipliers[days] || 3600;
    const expiresAt = new Date(Date.now() + sec * 1e3).toISOString();
    try {
      await messagesApi.expireAt(messageId, expiresAt);
      replaceMessage({ ...messages2.find((m) => m.id === messageId) || {}, expiresAt });
    } catch {
    }
  }
  async function exportChat() {
    if (!chatId) return;
    try {
      const { data } = await chatsApi.export(chatId, "json");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = data.filename || `chat-${chatId}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
    }
  }
  const insertEmoji = (shortcode) => {
    const input = composerRef.current;
    const pos = input?.selectionStart ?? 0;
    const end = input?.selectionEnd ?? pos;
    const next = text.slice(0, pos) + `:${shortcode}:` + text.slice(end);
    setText(next);
    sendTyping(true);
    if (input) {
      input.focus();
      const finalPos = pos + `:${shortcode}:`.length;
      requestAnimationFrame(() => input.setSelectionRange(finalPos, finalPos));
    }
  };
  const [savedId, setSavedId] = useState(null);
  const sendOnEnter = useSettingsStore((s) => s.settings.sendOnEnter);
  useEffect(() => {
    chatsApi.saved().then((r) => setSavedId(r.data?.id || null)).catch(() => {
    });
  }, []);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [videoSending, setVideoSending] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [composerError, setComposerError] = useState(null);
  const [expandedVideo, setExpandedVideo] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [pinned, setPinned] = useState([]);
  const [scheduleAt, setScheduleAt] = useState(null);
  const [autoDeleteSeconds, setAutoDeleteSeconds] = useState(null);
  const doSearch = async (q) => {
    if (!chatId || !q.trim()) {
      setSearchResults([]);
      setSearchQuery(q);
      return;
    }
    setSearchQuery(q);
    setSearching(true);
    try {
      setSearchResults(await messagesApi.search(chatId, q).then((r) => r.data || []));
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };
  const clearSearch = () => {
    setSearchQuery("");
    setSearchResults([]);
    setSearching(false);
  };
  const toggleSchedule = () => {
    if (scheduleAt) {
      setScheduleAt(null);
      return;
    }
    const d = new Date(Date.now() + 5 * 60 * 1e3);
    setScheduleAt(d.toISOString().slice(0, 16));
  };
  async function sendVideoMessage(clip) {
    if (!chatId) return;
    setComposerError(null);
    setVideoSending(true);
    try {
      await sendVideo({ blob: clip.blob, url: clip.url, mime: clip.mime, fallbackName: "video-message", poster: clip.poster }, "");
      setRecorderOpen(false);
    } catch (e) {
      setComposerError(e?.message || t("sendFailed"));
      throw e;
    } finally {
      setVideoSending(false);
    }
  }
  async function sendVoiceMessage(clip) {
    if (!chatId) throw new Error(t("sendFailed"));
    setComposerError(null);
    if (clip.size > MAX_AUDIO_BYTES) throw new Error(t("audioTooLarge"));
    const dataUrl = await fileToDataUrl(clip.blob, clip.mime);
    if (!dataUrl.startsWith("data:audio")) throw new Error(t("sendFailed"));
    const { data: uploaded } = await mediaApi.uploadAudio(dataUrl);
    if (!uploaded?.url) throw new Error(t("sendFailed"));
    const { data } = await messagesApi.send(chatId, "", [uploaded.url], "voice", {
      voice: { voiceUrl: uploaded.url, duration: clip.duration, waveform: clip.waveform, size: uploaded.size || clip.size, mime: uploaded.mime || clip.mime }
    });
    appendMessage(data);
    setVoiceOpen(false);
  }
  async function sendVideo(source, caption) {
    if (!chatId) return;
    const isBlob = !!source.blob;
    let uploaded = source.uploaded;
    if (!uploaded) {
      const dataUrl = source.dataUrl || (isBlob ? await blobToDataUrl(source.blob, source.mime || "video/webm") : await fileToDataUrl(source.file));
      if (!dataUrl) throw new Error(t("sendFailed"));
      const { data } = await mediaApi.uploadFile(dataUrl, source.file?.name || source.fallbackName || "video");
      if (!data?.url) throw new Error(t("sendFailed"));
      uploaded = data;
    }
    if (!uploaded?.url) throw new Error(t("sendFailed"));
    const ownedUrl = isBlob ? null : URL.createObjectURL(source.file);
    const ownedBlobUrl = isBlob && !source.url ? URL.createObjectURL(source.blob) : null;
    const objectUrl = isBlob ? source.url || ownedBlobUrl : ownedUrl;
    try {
      const [poster, probe] = await Promise.all([
        (source.poster ? Promise.resolve(source.poster) : captureFrame(objectUrl)).catch(() => ""),
        probeVideo(objectUrl, MAX_MEDIA_DURATION_SECONDS)
      ]);
      let thumbnailUrl;
      if (poster) {
        try {
          thumbnailUrl = (await mediaApi.upload(poster)).data.url;
        } catch {
          thumbnailUrl = void 0;
        }
      }
      const media = {
        videoUrl: uploaded.url,
        thumbnailUrl,
        duration: Math.max(0.1, probe.duration || 0.1),
        width: probe.width || void 0,
        height: probe.height || void 0,
        size: uploaded.size || (isBlob ? source.blob.size : source.file.size),
        mime: uploaded.mime || (source.file?.type || source.mime || "video/mp4")
      };
      const { data } = await messagesApi.send(chatId, caption, [uploaded.url], "video", media);
      appendMessage(data);
    } finally {
      if (ownedUrl) URL.revokeObjectURL(ownedUrl);
      if (ownedBlobUrl) URL.revokeObjectURL(ownedBlobUrl);
    }
  }
  async function attachFiles(list) {
    const picked = list ? Array.from(list).slice(0, MAX_FILES_PER_MESSAGE) : [];
    if (!picked.length || !chatId) return;
    setComposerError(null);
    setAttaching(true);
    const images = [];
    const docs = [];
    const videos = [];
    let consumed = false;
    const caption = textRef.current.trim();
    let pending = caption || null;
    const takeCaption = () => pending ?? "";
    const clearCaption = () => {
      if (caption && textRef.current.trim() === caption) setText("");
    };
    try {
      for (const file2 of picked) {
        try {
          const kind = attachmentKind(file2);
          const limit = kind === "image" ? MAX_IMAGE_BYTES : MAX_FILE_BYTES;
          if (file2.size > limit) {
            setComposerError(kind === "image" ? t("imageTooLarge") : t("fileTooLarge"));
            continue;
          }
          const dataUrl = await fileToDataUrl(file2, kind === "image" ? imageMimeForExt(file2.name) : void 0);
          if (kind === "image") {
            const { data } = await mediaApi.upload(dataUrl).catch(() => ({ data: null }));
            if (data?.url) images.push({ url: data.url, name: file2.name || "photo.jpg", size: file2.size, mime: data.mime || imageMimeForExt(file2.name) || file2.type || "image/jpeg" });
            else {
              const fallback = await mediaApi.uploadFile(dataUrl, file2.name).catch(() => ({ data: null }));
              if (fallback.data?.url) docs.push({ url: fallback.data.url, name: fallback.data.name || file2.name, size: fallback.data.size || file2.size, mime: fallback.data.mime || file2.type || "application/octet-stream" });
              else setComposerError(t("uploadFailed"));
            }
          } else if (kind === "video") {
            const { data } = await mediaApi.uploadFile(dataUrl, file2.name).catch(() => ({ data: null }));
            if (data?.url) videos.push({ file: file2, uploaded: data });
            else setComposerError(t("uploadFailed"));
          } else {
            const { data } = await mediaApi.uploadFile(dataUrl, file2.name).catch(() => ({ data: null }));
            if (data?.url) docs.push({ url: data.url, name: data.name || file2.name, size: data.size || file2.size, mime: data.mime || file2.type || "application/octet-stream" });
            else setComposerError(t("uploadFailed"));
          }
        } catch (e) {
          setComposerError(e?.message || t("uploadFailed"));
        }
      }
      for (const video2 of videos) {
        try {
          const used = takeCaption();
          await sendVideo({ file: video2.file, uploaded: video2.uploaded }, used);
          pending = null;
          consumed = true;
        } catch (e) {
          setComposerError(e?.message || t("sendFailed"));
        }
      }
      if (images.length) {
        try {
          const used = takeCaption();
          const { data } = await messagesApi.send(chatId, used, images.map((f) => f.url), "image", { kind: "image", files: images });
          appendMessage(data);
          pending = null;
          consumed = true;
        } catch (e) {
          setComposerError(e?.message || t("sendFailed"));
        }
      }
      if (docs.length) {
        try {
          const used = takeCaption();
          const { data } = await messagesApi.send(chatId, used, docs.map((f) => f.url), "file", { kind: "file", files: docs });
          appendMessage(data);
          pending = null;
          consumed = true;
        } catch (e) {
          setComposerError(e?.message || t("sendFailed"));
        }
      }
    } catch (e) {
      setComposerError(e?.message || t("sendFailed"));
    } finally {
      if (consumed) clearCaption();
      setAttaching(false);
    }
  }
  const onTyping = (v) => {
    textRef.current = v;
    setText(v);
    sendTyping(true);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => sendTyping(false), 1500);
  };
  const doDelete = async (mode) => {
    if (!menuFor) return;
    const id2 = menuFor.id;
    setMenuFor(null);
    try {
      await messagesApi.remove(id2, mode);
    } catch {
    }
    removeMessage(id2, mode);
  };
  const saveEdit = async (m, value) => {
    try {
      await messagesApi.edit(m.id, value);
      replaceMessage({ ...m, text: value, updatedAt: (/* @__PURE__ */ new Date()).toISOString() });
    } catch {
    }
    setEditing(null);
  };
  const otherMembers = (members[chatId || ""] || []).filter((m) => m.id !== user?.id);
  const presence = otherMembers[0] || null;
  const typingNickname = typingUsers[chatId || ""];
  const statusOf = (m) => m.senderId === user?.id ? m.status : void 0;
  const isAdmin = chat?.type === "group" && (members[chatId || ""] || []).some((m) => m.id === user?.id && (m.role === "owner" || m.role === "admin"));
  function Checks({ s }) {
    return /* @__PURE__ */ jsx("span", { className: "checks", style: { color: s === "read" ? "#7fb0ff" : "inherit" }, children: s === "sent" || !s ? "✓" : /* @__PURE__ */ jsx(Icon, { name: "checkDouble", size: 13 }) });
  }
  const grouped = useMemo(() => {
    const out = [];
    for (const m of messages2) {
      const day = dayKey(m.createdAt);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push({ m, time: timeShort(m.createdAt) });
      else out.push({ day, label: dayLabel(day, lang), items: [{ m, time: timeShort(m.createdAt) }] });
    }
    return out;
  }, [messages2, lang]);
  const busy = videoSending || attaching;
  return /* @__PURE__ */ jsxs("div", { className: "page", children: [
    /* @__PURE__ */ jsxs("div", { className: "mac-glass-panel page-head", style: { "--glass-fluidity": 0.7 }, children: [
      /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: () => nav("/chats"), "aria-label": t("back"), children: /* @__PURE__ */ jsx(Icon, { name: "arrowLeft" }) }),
      /* @__PURE__ */ jsx(GlassAvatar, { src: chat?.type === "saved" ? void 0 : presence?.avatarUrl, name: chat?.title || presence?.nickname || t("saved"), size: 40, online: true }),
      /* @__PURE__ */ jsxs("div", { className: "col gap-6", style: { minWidth: 0 }, children: [
        /* @__PURE__ */ jsx("span", { className: "page-title", children: chat?.type === "saved" ? t("saved") : chat?.title || presence?.nickname || presence?.login || "" }),
        /* @__PURE__ */ jsx("span", { className: "page-sub", children: typingNickname ? /* @__PURE__ */ jsxs("span", { className: "row gap-6", style: { display: "inline-flex" }, children: [
          /* @__PURE__ */ jsxs("span", { className: "typing-dots", children: [
            /* @__PURE__ */ jsx("span", {}),
            /* @__PURE__ */ jsx("span", {}),
            /* @__PURE__ */ jsx("span", {})
          ] }),
          t("typing")
        ] }) : chat?.type === "saved" ? t("savedDesc") : otherMembers.length ? `${otherMembers.length + 1} ${t("members")}` : "" })
      ] }),
      /* @__PURE__ */ jsx("span", { className: "spacer" }),
      chat?.type === "group" && /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: loadMore, "aria-label": t("members"), children: /* @__PURE__ */ jsx(Icon, { name: "users" }) }),
      canCall && /* @__PURE__ */ jsxs(Fragment, { children: [
        /* @__PURE__ */ jsx(CallButton, { chatId: activeChatId || "", peerId, peerName, callType: "audio", onCallStart: () => call.startCall("audio") }),
        /* @__PURE__ */ jsx(CallButton, { chatId: activeChatId || "", peerId, peerName, callType: "video", onCallStart: () => call.startCall("video") })
      ] }),
      chat?.type === "group" && /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: () => nav("/calls/group"), "aria-label": t("callGroup"), children: /* @__PURE__ */ jsx(Icon, { name: "users", size: 16 }) }),
      searchQuery && /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: clearSearch, "aria-label": t("clearSearch"), children: /* @__PURE__ */ jsx(Icon, { name: "close", size: 14 }) }),
      chat?.type === "group" && isAdmin && /* @__PURE__ */ jsxs("div", { style: { display: "flex", alignItems: "center", gap: 8 }, children: [
        /* @__PURE__ */ jsx("span", { style: { fontSize: 11, color: "rgba(255,255,255,0.6)" }, children: t("autoDelete") }),
        /* @__PURE__ */ jsxs(
          "select",
          {
            className: "glass-input",
            value: autoDeleteSeconds == null ? "off" : String(autoDeleteSeconds),
            onChange: (e) => {
              const v = e.target.value;
              const seconds = v === "off" ? null : Number(v);
              setAutoDeleteSeconds(seconds);
              chatsApi.autoDelete(chatId || "", seconds).catch(() => {
              });
            },
            style: { fontSize: 12, padding: "4px 8px", borderRadius: 6, background: "rgba(255,255,255,0.1)", border: "none", color: "inherit" },
            children: [
              /* @__PURE__ */ jsx("option", { value: "off", children: t("autoDeleteOff") }),
              /* @__PURE__ */ jsx("option", { value: "3600", children: t("autoDeleteHour") }),
              /* @__PURE__ */ jsx("option", { value: "86400", children: t("autoDeleteDay") }),
              /* @__PURE__ */ jsx("option", { value: "604800", children: t("autoDeleteWeek") })
            ]
          }
        ),
        /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: exportChat, "aria-label": t("exportChat"), children: /* @__PURE__ */ jsx(Icon, { name: "download", size: 14 }) })
      ] })
    ] }),
    chatId && /* @__PURE__ */ jsxs("div", { className: "search-bar", style: { padding: "8px 16px 0" }, children: [
      /* @__PURE__ */ jsx(
        "input",
        {
          className: "glass-input",
          value: searchQuery,
          onChange: (e) => setSearchQuery(e.target.value),
          onKeyDown: (e) => {
            if (e.key === "Enter") doSearch(e.target.value);
          },
          placeholder: t("searchMessages")
        }
      ),
      /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: () => doSearch(searchQuery), "aria-label": t("searchMessages"), children: /* @__PURE__ */ jsx(Icon, { name: "search", size: 16 }) }),
      searchQuery && /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: clearSearch, "aria-label": t("clearSearch"), children: /* @__PURE__ */ jsx(Icon, { name: "close", size: 14 }) })
    ] }),
    /* @__PURE__ */ jsx("div", { className: "scroll", ref: scrollRef, style: { "--glass-fluidity": 0.5, backgroundImage: settings.chatWallpaper ? `url(${settings.chatWallpaper})` : "none", backgroundSize: "cover", backgroundPosition: "center" }, children: /* @__PURE__ */ jsxs("div", { className: "messages", children: [
      oldest && messages2.length >= 50 && !searchQuery && /* @__PURE__ */ jsx("button", { className: "text-sm tap-target load-more", onClick: loadMore, children: t("loadMore") }),
      pinned.length > 0 && !searchQuery && /* @__PURE__ */ jsxs("div", { className: "day-group pinned-section", children: [
        /* @__PURE__ */ jsx("div", { className: "day-divider", children: /* @__PURE__ */ jsx("span", { children: t("pinned") }) }),
        pinned.map((p) => {
          const m = p.message;
          const mine = m.senderId === user?.id;
          const video2 = videoOf(m);
          const voice = voiceOf(m);
          const files = filesOf(m);
          return /* @__PURE__ */ jsxs("div", { className: `msg-row ${mine ? "out" : ""} pinned-row`, children: [
            /* @__PURE__ */ jsxs(
              "div",
              {
                className: `bubble ${mine ? "out" : "in"} ${m.type === "video" && video2 ? "video" : ""} ${m.type === "voice" && voice ? "voice-bubble" : ""} pinned-bubble`,
                onContextMenu: (e) => {
                  e.preventDefault();
                  setMenuFor(m);
                },
                children: [
                  video2 ? /* @__PURE__ */ jsx(VideoMessageBubble, { media: video2, meta: mine ? /* @__PURE__ */ jsx(Checks, { s: statusOf(m) }) : void 0, onExpand: () => setExpandedVideo(video2) }) : voice ? /* @__PURE__ */ jsx(VoiceMessageBubble, { voice, out: mine, meta: mine ? /* @__PURE__ */ jsx(Checks, { s: statusOf(m) }) : void 0 }) : m.type === "image" && files.length ? /* @__PURE__ */ jsx(ImageAttachment, { files, onOpen: (i) => setLightbox({ files: files.filter(isImageMedia), index: i }) }) : m.type === "file" && files.length ? /* @__PURE__ */ jsx(FileAttachment, { files }) : /* @__PURE__ */ jsx(EmojiText, { text: m.text }),
                  /* @__PURE__ */ jsxs("div", { className: "msg-meta pinned-meta", children: [
                    /* @__PURE__ */ jsx(Checks, { s: statusOf(m) }),
                    " ",
                    /* @__PURE__ */ jsx("span", { className: "msg-time", children: new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }),
                    " ",
                    /* @__PURE__ */ jsx("span", { className: "text-faint", style: { fontSize: 11, marginLeft: 6 }, children: t("pinnedBy") })
                  ] })
                ]
              }
            ),
            /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: (e) => {
              e.stopPropagation();
              pinnedApi.unpin(chatId || "", m.id).then(() => setPinned(pinned.filter((x) => x.messageId !== m.id))).catch(() => {
              });
            }, "aria-label": t("unpin"), children: /* @__PURE__ */ jsx(Icon, { name: "close", size: 14 }) })
          ] }, m.id);
        })
      ] }),
      !messages2.length && !searchQuery && /* @__PURE__ */ jsxs("div", { className: "center-empty", children: [
        /* @__PURE__ */ jsx(Icon, { name: "chat", size: 38 }),
        /* @__PURE__ */ jsx("p", { children: t("noMessages") })
      ] }),
      searchQuery && searching && /* @__PURE__ */ jsx("div", { className: "center-empty", children: /* @__PURE__ */ jsx("p", { children: t("searching") }) }),
      searchQuery && !searching && searchResults.length === 0 && /* @__PURE__ */ jsxs("div", { className: "center-empty", children: [
        /* @__PURE__ */ jsx(Icon, { name: "search", size: 38 }),
        /* @__PURE__ */ jsx("p", { children: t("noSearchResults") })
      ] }),
      searchQuery && !searching && searchResults.length > 0 && /* @__PURE__ */ jsxs("div", { className: "day-group", children: [
        /* @__PURE__ */ jsx("div", { className: "day-divider", children: /* @__PURE__ */ jsx("span", { children: t("searchResults") }) }),
        searchResults.map((m) => {
          const mine = m.senderId === user?.id;
          const video2 = videoOf(m);
          const voice = voiceOf(m);
          const files = filesOf(m);
          return /* @__PURE__ */ jsx("div", { className: `msg-row ${mine ? "out" : ""}`, children: /* @__PURE__ */ jsxs(
            "div",
            {
              className: `bubble ${mine ? "out" : "in"} ${m.type === "video" && video2 ? "video" : ""} ${m.type === "voice" && voice ? "voice-bubble" : ""}`,
              onContextMenu: (e) => {
                e.preventDefault();
                setMenuFor(m);
              },
              children: [
                video2 ? /* @__PURE__ */ jsx(VideoMessageBubble, { media: video2, meta: mine ? /* @__PURE__ */ jsx(Checks, { s: statusOf(m) }) : void 0, onExpand: () => setExpandedVideo(video2) }) : voice ? /* @__PURE__ */ jsx(VoiceMessageBubble, { voice, out: mine, meta: mine ? /* @__PURE__ */ jsx(Checks, { s: statusOf(m) }) : void 0 }) : m.type === "image" && files.length ? /* @__PURE__ */ jsx(ImageAttachment, { files, onOpen: (i) => setLightbox({ files: files.filter(isImageMedia), index: i }) }) : m.type === "file" && files.length ? /* @__PURE__ */ jsx(FileAttachment, { files }) : /* @__PURE__ */ jsx(EmojiText, { text: m.text }),
                m.replyToMessageId && /* @__PURE__ */ jsx(ReplyHint, { replied: m.replied, mine, members: members[chatId || ""] || [] }),
                m.forwardToMessageId && /* @__PURE__ */ jsx(ForwardHint, { forwarded: m.forwarded, mine, members: members[chatId || ""] || [] }),
                /* @__PURE__ */ jsx(ReactionsRow, { message: m, mine, onToggle: toggleReaction }),
                /* @__PURE__ */ jsxs("div", { className: "msg-meta", children: [
                  /* @__PURE__ */ jsx(Checks, { s: statusOf(m) }),
                  " ",
                  /* @__PURE__ */ jsx("span", { className: "msg-time", children: new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })
                ] })
              ]
            }
          ) }, m.id);
        })
      ] }),
      !searchQuery && grouped.map((group) => /* @__PURE__ */ jsxs("div", { className: "day-group", children: [
        /* @__PURE__ */ jsx("div", { className: "day-divider", children: /* @__PURE__ */ jsx("span", { children: group.label }) }),
        group.items.map(({ m, time }) => {
          const mine = m.senderId === user?.id;
          const video2 = videoOf(m);
          const voice = voiceOf(m);
          const files = filesOf(m);
          const caption = m.text.trim();
          return /* @__PURE__ */ jsxs("div", { className: `msg-row ${mine ? "out" : ""}`, children: [
            /* @__PURE__ */ jsxs(
              "div",
              {
                className: `bubble ${mine ? "out" : "in"} ${m.type === "video" && video2 ? "video" : ""} ${m.type === "voice" && voice ? "voice-bubble" : ""}`,
                onContextMenu: (e) => {
                  e.preventDefault();
                  setMenuFor(m);
                },
                onDoubleClick: () => mine && m.type === "text" && setEditing(m),
                children: [
                  chat?.type === "group" && !mine && /* @__PURE__ */ jsx("div", { className: "text-faint bubble-author", children: members[chatId || ""]?.find((x) => x.id === m.senderId)?.nickname || presence?.nickname || "—" }),
                  video2 ? /* @__PURE__ */ jsx(VideoMessageBubble, { media: video2, meta: mine ? /* @__PURE__ */ jsx(Checks, { s: statusOf(m) }) : void 0, onExpand: () => setExpandedVideo(video2) }) : voice ? /* @__PURE__ */ jsx(VoiceMessageBubble, { voice, out: mine, meta: mine ? /* @__PURE__ */ jsx(Checks, { s: statusOf(m) }) : void 0 }) : m.type === "image" && files.length ? /* @__PURE__ */ jsx(ImageAttachment, { files, onOpen: (i) => setLightbox({ files: files.filter(isImageMedia), index: i }) }) : m.type === "file" && files.length ? /* @__PURE__ */ jsx(FileAttachment, { files }) : /* @__PURE__ */ jsx(EmojiText, { text: m.text }),
                  m.forwardToMessageId && /* @__PURE__ */ jsx(ForwardHint, { forwarded: m.forwarded, mine, members: members[chatId || ""] || [] }),
                  /* @__PURE__ */ jsx(ReactionsRow, { message: m, mine, onToggle: toggleReaction }),
                  m.replyToMessageId && /* @__PURE__ */ jsx(ReplyHint, { replied: m.replied ?? findReplied(messages2, m.replyToMessageId), mine, members: members[chatId || ""] || [] }),
                  caption && m.type !== "text" && m.type !== "emoji" && /* @__PURE__ */ jsx("div", { className: "bubble-caption", children: m.text }),
                  m.type !== "video" && m.type !== "voice" && /* @__PURE__ */ jsxs("span", { className: "bubble-meta", children: [
                    time,
                    m.updatedAt ? ` • ${t("edited")}` : "",
                    mine && /* @__PURE__ */ jsx(Checks, { s: statusOf(m) })
                  ] })
                ]
              }
            ),
            /* @__PURE__ */ jsxs("div", { className: "msg-actions", children: [
              mine && m.type === "text" && /* @__PURE__ */ jsx("button", { className: "msg-action", onClick: () => setEditing(m), "aria-label": t("editMessage"), children: /* @__PURE__ */ jsx(Icon, { name: "edit", size: 15 }) }),
              /* @__PURE__ */ jsx("button", { className: "msg-action", onClick: () => setReplyingTo(m), "aria-label": t("reply"), children: m.id === replyingTo?.id ? /* @__PURE__ */ jsx(Icon, { name: "close", size: 13 }) : /* @__PURE__ */ jsx(Icon, { name: "reply", size: 13 }) }),
              /* @__PURE__ */ jsx("button", { className: "msg-action", onClick: (ev) => {
                ev.stopPropagation();
                setReactingFor(m.id);
              }, "aria-label": t("reaction"), children: /* @__PURE__ */ jsx("span", { style: { fontSize: 13 }, children: Object.values(reactions[m.id] || {}).some((x) => x.mine) ? "✓" : "+" }) }),
              reactingFor === m.id && /* @__PURE__ */ jsxs("div", { className: "reaction-picker", style: { position: "absolute", bottom: 34, right: 2, background: "rgba(0,0,0,0.6)", borderRadius: 8, padding: 6, gap: 4, display: "flex", flexWrap: "wrap", zIndex: 50 }, children: [
                ["👍", "❤️", "😂", "🔥", "👏", "🎉", "😮", "😎"].map((emoji) => /* @__PURE__ */ jsx("button", { className: "msg-action", onClick: (ev) => {
                  ev.stopPropagation();
                  toggleReaction(m.id, emoji);
                  setReactingFor(null);
                }, style: { padding: 4, fontSize: 18 }, children: emoji }, emoji)),
                /* @__PURE__ */ jsx("button", { className: "msg-action", onClick: (ev) => {
                  ev.stopPropagation();
                  setReactingFor(null);
                }, style: { padding: 4, fontSize: 14 }, children: "✕" })
              ] }),
              mine && /* @__PURE__ */ jsx("button", { className: "msg-action", onClick: () => setMessageExpire(m.id), "aria-label": m.expiresAt ? t("clearExpire") : t("setExpire"), children: /* @__PURE__ */ jsx("span", { style: { fontSize: 13 }, children: m.expiresAt ? "⏳" : "⏱" }) }),
              isAdmin && !pinned.some((p) => p.messageId === m.id) && /* @__PURE__ */ jsx("button", { className: "msg-action", onClick: () => pinnedApi.pin(chatId || "", m.id).then(() => pinnedApi.list(chatId || "").then((r) => setPinned(r.data || []))).catch(() => {
              }), "aria-label": t("pin"), children: /* @__PURE__ */ jsx(Icon, { name: "bookmark", size: 13 }) }),
              /* @__PURE__ */ jsx("button", { className: "msg-action", onClick: () => setMenuFor(m), "aria-label": t("deleteMessage"), children: /* @__PURE__ */ jsx(Icon, { name: "trash", size: 15 }) })
            ] })
          ] }, m.id);
        })
      ] }, group.day))
    ] }) }),
    /* @__PURE__ */ jsxs("div", { className: "mac-glass-panel composer", style: { "--glass-fluidity": 0.7 }, children: [
      /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: () => document.getElementById("msg-file")?.click(), disabled: busy || !chatId, "aria-label": t("attachFile"), children: /* @__PURE__ */ jsx(Icon, { name: "paperclip" }) }),
      /* @__PURE__ */ jsx("input", { id: "msg-file", type: "file", accept: "*/*", multiple: true, hidden: true, onChange: (e) => {
        const files = e.target.files;
        e.target.value = "";
        void attachFiles(files);
      } }),
      /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn media-btn", onClick: () => document.getElementById("msg-media")?.click(), disabled: busy || !chatId, "aria-label": t("uploadPhoto"), children: /* @__PURE__ */ jsx(Icon, { name: "image" }) }),
      /* @__PURE__ */ jsx("input", { id: "msg-media", type: "file", accept: "image/*,video/*", multiple: true, hidden: true, onChange: (e) => {
        const files = e.target.files;
        e.target.value = "";
        void attachFiles(files);
      } }),
      /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: () => setEmojiPickerOpen(true), "aria-label": t("emojiPicker"), children: /* @__PURE__ */ jsx(Icon, { name: "smile", size: 18 }) }),
      /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: toggleSchedule, "aria-label": t("schedule"), children: /* @__PURE__ */ jsx(Icon, { name: "clock", size: 16 }) }),
      scheduleAt && /* @__PURE__ */ jsxs("div", { style: { display: "flex", alignItems: "center", gap: 6 }, children: [
        /* @__PURE__ */ jsx(
          "input",
          {
            className: "glass-input",
            type: "datetime-local",
            value: scheduleAt,
            onChange: (e) => setScheduleAt(e.target.value),
            style: { width: 170, padding: "8px 10px", fontSize: 13 }
          }
        ),
        /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: () => setScheduleAt(null), "aria-label": t("clear"), children: /* @__PURE__ */ jsx(Icon, { name: "close", size: 14 }) })
      ] }),
      /* @__PURE__ */ jsx(
        "button",
        {
          className: `glass-btn icon-btn ${videoSending ? "loading" : ""}`,
          onClick: () => {
            setComposerError(null);
            setRecorderOpen(true);
          },
          disabled: busy || !chatId,
          "aria-label": t("recordVideo"),
          children: /* @__PURE__ */ jsx(Icon, { name: "video" })
        }
      ),
      /* @__PURE__ */ jsx(
        "input",
        {
          className: "glass-input",
          ref: composerRef,
          value: text,
          onChange: (e) => onTyping(e.target.value),
          onKeyDown: (e) => {
            if (e.key === "Enter" && !e.shiftKey && sendOnEnter) {
              e.preventDefault();
              send();
            }
          },
          placeholder: videoSending ? t("videoSending") : attaching ? t("uploadingFile") : t("messagePlaceholder")
        }
      ),
      text.trim() ? /* @__PURE__ */ jsx("button", { className: "glass-btn primary icon-btn send-btn", onClick: send, "aria-label": t("send"), children: /* @__PURE__ */ jsx(Icon, { name: "send", size: 18 }) }) : /* @__PURE__ */ jsx("button", { className: "glass-btn primary icon-btn mic-btn", onClick: () => {
        setComposerError(null);
        setVoiceOpen(true);
      }, disabled: busy || !chatId, "aria-label": t("recordVoice"), children: /* @__PURE__ */ jsx(Icon, { name: "mic", size: 18 }) })
    ] }),
    replyingTo && /* @__PURE__ */ jsx(ReplyPill, { message: replyingTo, members: members[chatId || ""] || [], onClear: () => setReplyingTo(null), onFocus: () => composerRef.current?.focus() }),
    composerError && /* @__PURE__ */ jsx("div", { className: "composer-error", children: composerError }),
    menuFor && /* @__PURE__ */ jsx(Modal, { title: t("deleteMessage"), onClose: () => setMenuFor(null), children: /* @__PURE__ */ jsxs("div", { className: "col gap-6", children: [
      menuFor.senderId === user?.id && menuFor.type === "text" && /* @__PURE__ */ jsxs(GlassButton, { onClick: () => {
        setEditing(menuFor);
        setMenuFor(null);
      }, children: [
        /* @__PURE__ */ jsx(Icon, { name: "edit", size: 16 }),
        " ",
        t("editMessage")
      ] }),
      /* @__PURE__ */ jsxs(GlassButton, { onClick: () => doDelete("me"), children: [
        /* @__PURE__ */ jsx(Icon, { name: "trash", size: 16 }),
        " ",
        t("deleteForMe")
      ] }),
      menuFor.senderId === user?.id && chat?.type !== "saved" && /* @__PURE__ */ jsxs(GlassButton, { variant: "danger", onClick: () => doDelete("all"), children: [
        /* @__PURE__ */ jsx(Icon, { name: "trash", size: 16 }),
        " ",
        t("deleteForAll")
      ] }),
      /* @__PURE__ */ jsx(GlassButton, { onClick: () => setMenuFor(null), children: t("cancel") })
    ] }) }),
    editing && /* @__PURE__ */ jsx(EditModal, { message: editing, onClose: () => setEditing(null), onSave: saveEdit }),
    recorderOpen && /* @__PURE__ */ jsx(VideoRecorderModal, { open: true, onClose: () => setRecorderOpen(false), onSend: sendVideoMessage }),
    voiceOpen && /* @__PURE__ */ jsx(VoiceRecorderModal, { open: true, onClose: () => setVoiceOpen(false), onSend: sendVoiceMessage }),
    expandedVideo && /* @__PURE__ */ jsx(VideoPlayerModal, { media: expandedVideo, onClose: () => setExpandedVideo(null) }),
    lightbox && /* @__PURE__ */ jsx(
      ImageLightbox,
      {
        images: lightbox.files,
        index: lightbox.index,
        onClose: () => setLightbox(null),
        onIndex: (index) => setLightbox((l) => l ? { ...l, index } : l)
      }
    ),
    emojiPickerOpen && /* @__PURE__ */ jsx(EmojiPicker, { open: true, onClose: () => setEmojiPickerOpen(false), onSelect: insertEmoji })
  ] });
}
function findReplied(messages2, id) {
  if (!id) return void 0;
  return messages2.find((m) => m.id === id);
}
function memberNick(members, senderId) {
  if (!senderId) return "";
  const m = members.find((x) => x.id === senderId);
  return m?.nickname || m?.login || "";
}
function ReplyHint({ replied, mine, members }) {
  const { t } = useI18n();
  if (!replied) return null;
  const label = mine ? t("you") : memberNick(members, replied.senderId) || "-";
  const preview = String(replied.text || "").slice(0, 60);
  return /* @__PURE__ */ jsxs("div", { className: "reply-hint", children: [
    /* @__PURE__ */ jsx("span", { className: "reply-label", children: t("replyTo") }),
    " ",
    /* @__PURE__ */ jsx("span", { className: "reply-author", children: label }),
    " ",
    /* @__PURE__ */ jsx("span", { className: "reply-text", children: preview })
  ] });
}
function ReplyPill({ message, members, onClear, onFocus }) {
  const { t } = useI18n();
  const preview = String(message.text || "").slice(0, 80);
  const author = memberNick(members, message.senderId) || message.senderId;
  return /* @__PURE__ */ jsxs("div", { className: "reply-pill", style: { display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderRadius: 10, background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)", marginBottom: 8 }, onClick: onFocus, children: [
    /* @__PURE__ */ jsx("div", { style: { fontSize: 11, color: "rgba(255,255,255,0.55)", flex: "0 0 auto" }, children: t("replyTo") }),
    /* @__PURE__ */ jsxs("div", { style: { flex: 1, minWidth: 0, overflow: "hidden" }, children: [
      /* @__PURE__ */ jsx("div", { style: { fontWeight: 600, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }, children: author }),
      /* @__PURE__ */ jsx("div", { style: { fontSize: 12, opacity: 0.85, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }, children: preview })
    ] }),
    /* @__PURE__ */ jsx("button", { className: "glass-btn icon-btn", onClick: (e) => {
      e.stopPropagation();
      onClear();
    }, "aria-label": t("replyCancel"), style: { padding: 4, flex: "0 0 auto" }, children: /* @__PURE__ */ jsx(Icon, { name: "close", size: 14 }) })
  ] });
}
function ForwardHint({ forwarded, mine, members }) {
  const { t } = useI18n();
  if (!forwarded) return null;
  const author = memberNick(members, forwarded.senderId) || forwarded.senderId;
  return /* @__PURE__ */ jsxs("div", { className: "forward-hint", style: { fontSize: 11, color: "rgba(255,255,255,0.55)", marginBottom: 4, paddingBottom: 4, borderBottom: "1px solid rgba(255,255,255,0.1)" }, children: [
    t("forwardedFrom"),
    " ",
    /* @__PURE__ */ jsx("span", { className: "text-faint", children: author })
  ] });
}
function ReactionsRow({ message, mine, onToggle }) {
  const { t } = useI18n();
  const reactions = message.reactions;
  if (!reactions || Object.keys(reactions).length === 0) return null;
  return /* @__PURE__ */ jsx("div", { className: "reactions-row", style: { fontSize: 12, display: "flex", gap: 4, flexWrap: "wrap", marginTop: 2 }, children: Object.entries(reactions).map(([emoji, { count, mine: my }]) => /* @__PURE__ */ jsxs("button", { className: "msg-action", onClick: () => onToggle(message.id, emoji), style: { padding: "2px 6px", fontSize: 12, borderRadius: 6 }, children: [
    emoji,
    " ",
    count,
    my ? " ✓" : ""
  ] }, emoji)) });
}
function dayKey(iso) {
  if (!iso) return "";
  const d = new Date(iso.includes(" ") ? iso.replace(" ", "T") + "Z" : iso);
  return d.toDateString();
}
function dayLabel(key, lang) {
  if (!key) return "";
  const d = new Date(key);
  const now = /* @__PURE__ */ new Date();
  const today = now.toDateString();
  const yesterday = new Date(now.getTime() - 864e5).toDateString();
  if (key === today) return lang === "ru" ? "Сегодня" : "Today";
  if (key === yesterday) return lang === "ru" ? "Вчера" : "Yesterday";
  return d.toLocaleDateString(lang === "ru" ? "ru-RU" : "en-US", { day: "numeric", month: "long", year: d.getFullYear() === now.getFullYear() ? void 0 : "numeric" });
}
function EditModal({ message, onClose, onSave }) {
  const { t } = useI18n();
  const [value, setValue] = useState(message.text);
  return /* @__PURE__ */ jsxs(Modal, { title: t("editMessage"), onClose, children: [
    /* @__PURE__ */ jsx("input", { className: "glass-input", value, onChange: (e) => setValue(e.target.value), autoFocus: true }),
    /* @__PURE__ */ jsxs("div", { className: "row gap-6", style: { marginTop: 14 }, children: [
      /* @__PURE__ */ jsx(GlassButton, { variant: "primary", style: { flex: 1 }, onClick: () => onSave(message, value.trim() || message.text), children: t("save") }),
      /* @__PURE__ */ jsx(GlassButton, { style: { flex: 1 }, onClick: onClose, children: t("cancel") })
    ] })
  ] });
}
const localStorage$1 = {
  store: /* @__PURE__ */ new Map(),
  getItem(k) {
    return this.store.has(k) ? this.store.get(k) : null;
  },
  setItem(k, v) {
    this.store.set(k, String(v));
  },
  removeItem(k) {
    this.store.delete(k);
  }
};
globalThis.localStorage = localStorage$1;
if (typeof globalThis.FileReader === "undefined") {
  globalThis.FileReader = class {
    constructor() {
      __publicField(this, "result", null);
      __publicField(this, "onload", null);
      __publicField(this, "onerror", null);
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = `data:${blob.type};base64,${Buffer.from(buf).toString("base64")}`;
        this.onload?.();
      }).catch(() => this.onerror?.());
    }
  };
}
let failures = 0;
const check = (name, fn, minLength = 20) => {
  try {
    const html = fn();
    if (!html || html.length < minLength) throw new Error("empty render");
    if (/undefined|NaN|\[object Object\]/.test(html)) console.log(`WARN ${name}: suspicious output`);
    console.log(`PASS ${name} (${html.length} chars)`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name} :: ${e?.message}`);
  }
};
const chats = [
  { id: "11111111-1111-4111-8111-111111111111", type: "private", title: "Личный", lastMessageAt: "2026-10-11T05:00:00.000Z", lastMessageText: "привет", lastMessageType: "text", unreadCount: 3 },
  { id: "22222222-2222-4222-8222-222222222222", type: "group", title: "Группа", lastMessageAt: "2026-10-10T05:00:00.000Z", lastMessageType: "voice", unreadCount: 0 },
  { id: "33333333-3333-4333-8333-333333333333", type: "saved", lastMessageAt: "2026-10-09T05:00:00.000Z", lastMessageType: "image" },
  { id: "44444444-4444-4444-8444-444444444444", type: "private", title: "Файлы", lastMessageAt: "2026-10-08T05:00:00.000Z", lastMessageType: "file", lastMessageText: "Отчёт.pdf" }
];
const messages = [
  { id: "m1", chatId: "c1", senderId: "me", text: "Привет!", status: "read", type: "text", createdAt: "2026-10-11T04:00:00.000Z" },
  { id: "m2", chatId: "c1", senderId: "other", text: "", status: "sent", type: "voice", createdAt: "2026-10-11T04:05:00.000Z", media: { kind: "voice", voice: { voiceUrl: "/api/media/a.weba", duration: 12.5, waveform: [0.2, 0.8, 1], size: 4200, mime: "audio/webm" } } },
  { id: "m3", chatId: "c1", senderId: "me", text: "вот фото", status: "read", type: "image", createdAt: "2026-10-11T04:06:00.000Z", media: { kind: "image", files: [{ url: "/api/media/p.png", name: "p.png", size: 100, mime: "image/png" }] } },
  { id: "m4", chatId: "c1", senderId: "other", text: "", status: "sent", type: "file", createdAt: "2026-10-11T04:07:00.000Z", media: { kind: "file", files: [{ url: "/api/media/d.bin", name: "notes.bin", size: 2048, mime: "application/octet-stream" }] } },
  { id: "m5", chatId: "c1", senderId: "me", text: "", status: "sent", type: "video", createdAt: "2026-10-11T04:08:00.000Z", media: { videoUrl: "/api/media/v.mp4", duration: 12.5, size: 1e3, mime: "video/mp4" } },
  { id: "m6", chatId: "c1", senderId: "other", text: "вчерашнее", status: "read", type: "text", createdAt: "2026-10-09T04:00:00.000Z" }
];
const folders = [
  { id: "f1", name: "Работа", color: "#8b5cf6", chatIds: [chats[0].id], types: [], position: 0 },
  { id: "f2", name: "Группы", color: "#10b981", chatIds: [], types: ["group"], position: 1 }
];
useChatStore.setState({
  chats,
  loadingChats: false,
  loaded: true,
  messages,
  activeChatId: "c1",
  members: { c1: [{ id: "other", nickname: "Ольга" }, { id: "me", nickname: "Я" }] },
  typingUsers: { c1: "Ольга" }
});
globalThis.fetch = () => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve("[]"), json: () => Promise.resolve([]) });
const wrap = (path, element) => /* @__PURE__ */ jsx(I18nProvider, { children: /* @__PURE__ */ jsx(MemoryRouter, { initialEntries: [path], children: /* @__PURE__ */ jsx(Routes, { children: /* @__PURE__ */ jsx(Route, { path, element }) }) }) });
for (const lang of ["ru", "en"]) {
  localStorage$1.setItem("maxandra.lang", lang);
  check(`ChatsPage [${lang}]`, () => renderToString(wrap("/chats", /* @__PURE__ */ jsx(ChatsPage, {}))));
  check(`ChatPage [${lang}]`, () => renderToString(wrap("/chats/c1", /* @__PURE__ */ jsx(ChatPage, {}))));
}
const file = (name, type) => {
  const f = new Blob(["x"], { type });
  f.name = name;
  return f;
};
const routingCases = [
  ["png by ext", file("a.png", ""), "image"],
  ["jpeg by ext", file("a.jpg", ""), "image"],
  ["gif by ext", file("a.gif", ""), "image"],
  ["webp by ext", file("a.webp", ""), "image"],
  ["avif by ext", file("a.avif", ""), "image"],
  ["png by type", file("a.png", "image/png"), "image"],
  ["jpeg by type", file("a.jpg", "image/jpeg"), "image"],
  ["tiff by ext -> doc", file("a.tiff", ""), "doc"],
  ["tiff by type -> doc", file("a.tiff", "image/tiff"), "doc"],
  ["bmp by type -> doc", file("a.bmp", "image/x-ms-bmp"), "doc"],
  ["heic by type -> doc", file("a.heic", "image/heic"), "doc"],
  ["ico by type -> doc", file("a.ico", "image/x-icon"), "doc"],
  ["mp4 by ext", file("a.mp4", ""), "video"],
  ["mov by type", file("a.mov", "video/quicktime"), "video"],
  ["mkv by type", file("a.mkv", "video/x-matroska"), "video"],
  ["mp4 by type", file("a.mp4", "video/mp4"), "video"],
  ["pdf by type", file("a.pdf", "application/pdf"), "doc"],
  ["unknown ext", file("a.xyz", "application/octet-stream"), "doc"],
  ["uppercase PNG", file("A.PNG", ""), "image"]
];
for (const [label, f, expected] of routingCases) {
  check(`attachmentKind ${label}`, () => {
    const got = attachmentKind(f);
    if (got !== expected) throw new Error(`expected ${expected}, got ${got}`);
    return `routing ok (${expected})`;
  }, 5);
}
const previewCases = [
  [{ lastMessageType: "video" }, "videoMessage"],
  [{ lastMessageType: "voice" }, "voiceMessage"],
  [{ lastMessageType: "image" }, "photo"],
  [{ lastMessageType: "file" }, "file"],
  [{ lastMessageType: "text" }, null],
  [{}, null]
];
for (const [chat, expected] of previewCases) {
  const got = mediaPreviewKey(chat.lastMessageType || "text");
  check(`mediaPreviewKey ${chat.lastMessageType || "none"}`, () => {
    if (got !== expected) throw new Error(`expected ${expected}, got ${got}`);
    return `preview key ok (${expected})`;
  }, 5);
}
for (const key of ["videoMessage", "voiceMessage", "photo", "file"]) {
  for (const lang of ["ru", "en"]) {
    check(`translate ${key} [${lang}]`, () => {
      const text = translate(lang, key);
      if (!text || text === key) throw new Error("untranslated");
      return text;
    }, 3);
  }
}
const previewDecisionCases = [
  // новая строка: метка + подпись автора → показываем подпись, даже если она похожа на метку
  [{ lastMessageType: "file", lastMessageLabel: "file", lastMessageDetail: "Отчёт.pdf", lastMessageIsService: false, lastMessageText: "Файл · договор.pdf" }, "caption", "Файл · договор.pdf"],
  [{ lastMessageType: "image", lastMessageLabel: "photo", lastMessageIsService: false, lastMessageText: "Фото с котика" }, "caption", "Фото с котика"],
  // новая строка без подписи → метка + деталь
  [{ lastMessageType: "file", lastMessageLabel: "file", lastMessageDetail: "Отчёт.pdf", lastMessageIsService: true, lastMessageText: "Файл · Отчёт.pdf" }, "label", ""],
  [{ lastMessageType: "image", lastMessageLabel: "photo", lastMessageIsService: true, lastMessageText: "Фото" }, "label", ""],
  // легаси-строка без флага и метки: русская служебная подпись → метка
  [{ lastMessageType: "video", lastMessageText: "[videomessage]" }, "label", ""],
  [{ lastMessageType: "voice", lastMessageText: "Голосовое сообщение" }, "label", ""],
  // легаси-строка с настоящей подписью → подпись
  [{ lastMessageType: "video", lastMessageText: "Мой клип" }, "caption", "Мой клип"],
  // обычный текст: kind='caption' без иконки (рендер добавляет иконку только для медиа)
  [{ lastMessageType: "text", lastMessageText: "привет" }, "caption", "привет"],
  [{ lastMessageType: "text", lastMessageText: "" }, "text", ""]
];
for (const [chat, kind, text] of previewDecisionCases) {
  check(`previewParts ${kind} ${JSON.stringify(chat.lastMessageText)}`, () => {
    const got = previewParts(chat);
    if (got.kind !== kind || text && got.text !== text) throw new Error(`expected ${kind}/${text}, got ${got.kind}/${got.text}`);
    if (kind === "label" && !got.labelKey) throw new Error("missing labelKey");
    if (kind === "label" && chat.lastMessageDetail && got.detail !== ` · ${chat.lastMessageDetail}`) throw new Error(`detail lost: ${got.detail}`);
    return `preview ok (${kind})`;
  }, 5);
}
async function dataUrlChecks() {
  const { fileToDataUrl: fileToDataUrl2 } = await Promise.resolve().then(() => video);
  const blob = new Blob([new Uint8Array(16)], { type: "video/mp4" });
  const url = await fileToDataUrl2(blob, "video/mp4");
  check("fileToDataUrl keeps correct mime", () => {
    if (!url.startsWith("data:video/mp4;base64,")) throw new Error("wrong mime: " + url.slice(0, 40));
    return "mime ok";
  }, 5);
  const forced = await fileToDataUrl2(blob, "video/quicktime");
  check("fileToDataUrl forces different mime", () => {
    if (!forced.startsWith("data:video/quicktime;base64,")) throw new Error("mime not replaced");
    return "replace ok";
  }, 5);
}
const folder = { id: "f", name: "F", color: "#5b8cff", chatIds: ["c1"], types: ["group"], position: 0 };
const folderCases = [
  [{ id: "c1", type: "private" }, true],
  [{ id: "c2", type: "group" }, true],
  [{ id: "c3", type: "saved" }, false]
];
for (const [chat, expected] of folderCases) {
  check(`folderMatches ${chat.id}`, () => {
    const got = folderMatches(folder, chat);
    if (got !== expected) throw new Error(`expected ${expected}, got ${got}`);
    return `folder ok`;
  }, 5);
}
check("FolderModal create", () => renderToString(wrap("/chats", /* @__PURE__ */ jsx(FolderModal, { folder: null, chats, onClose: () => {
}, onSave: () => {
} }))));
check("FolderModal edit", () => renderToString(wrap("/chats", /* @__PURE__ */ jsx(FolderModal, { folder: folders[0], chats, onClose: () => {
}, onSave: () => {
}, onDelete: () => {
} }))));
check("VoiceRecorderModal idle", () => renderToString(wrap("/chats/c1", /* @__PURE__ */ jsx(VoiceRecorderModal, { open: true, onClose: () => {
}, onSend: () => {
} }))));
check("VoiceMessageBubble", () => renderToString(wrap("/chats/c1", /* @__PURE__ */ jsx(VoiceMessageBubble, { voice: { voiceUrl: "/api/media/a.weba", duration: 12.5, waveform: [0.2, 0.8, 1], size: 4200, mime: "audio/webm" }, out: true, meta: /* @__PURE__ */ jsx("span", { children: "✓" }) }))));
check("FileAttachment", () => renderToString(wrap("/chats/c1", /* @__PURE__ */ jsx(FileAttachment, { files: [{ url: "/api/media/d.bin", name: "notes.bin", size: 2048, mime: "application/octet-stream" }] }))));
check("ImageLightbox", () => renderToString(wrap("/chats/c1", /* @__PURE__ */ jsx(ImageLightbox, { images: [{ url: "/api/media/p.png", name: "p.png", size: 10, mime: "image/png" }], index: 0, onClose: () => {
}, onIndex: () => {
} }))));
const fakeClip = { blob: new Blob([new Uint8Array(8)], { type: "audio/webm" }), url: "/api/media/rec.weba", mime: "audio/webm", duration: 12.5, waveform: [0.2, 0.8, 1], size: 4200 };
const previewHtml = renderToString(wrap("/chats/c1", /* @__PURE__ */ jsx(VoicePreview, { clip: fakeClip })));
check("VoicePreview has audio element", () => {
  if (!/<audio[^>]+src="\/api\/media\/rec.weba"/.test(previewHtml)) throw new Error("missing <audio> in preview: playback would be inert");
  return `preview ok (${previewHtml.length})`;
}, 10);
check("VoicePreview has play button", () => {
  if (!/voice-play/.test(previewHtml)) throw new Error("missing play button");
  return "play ok";
}, 5);
check("Waveform empty", () => renderToString(/* @__PURE__ */ jsx(Waveform, { waveform: [] })), 10);
check("useVoiceRecorder hook", () => {
  if (typeof useVoiceRecorder !== "function") throw new Error("hook missing");
  return "hook ok";
}, 5);
const ruKeys = Object.keys(dict.ru);
const enKeys = new Set(Object.keys(dict.en));
const missing = ruKeys.filter((k) => !enKeys.has(k) || !dict.en[k]);
check("i18n parity", () => {
  if (missing.length) throw new Error(`missing en keys: ${missing.join(", ")}`);
  return `i18n ok (${ruKeys.length} keys)`;
}, 5);
void dataUrlChecks().then(() => {
  console.log(failures ? `
${failures} failures` : "\nall renders ok");
  process.exit(failures ? 1 : 0);
});
