import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { GlassButton, IconFileText, IconCheck, IconBack, Toggle, MODAL_BACKDROP, ModalPortal } from "./ui";
import { ModalShell } from "./ChatParts";
import { useApp } from "../state/store";

/* ============================================================
   УСЛОВИЯ ПОЛЬЗОВАТЕЛЬСКОГО СОГЛАШЕНИЯ (Terms of Service)
   ============================================================ */
export const TERMS_OF_SERVICE = `
<h2>Пользовательское соглашение MAXandra</h2>
<p><strong>Вступление в силу:</strong> 15 ноября 2026 года</p>

<h3>1. Общие положения</h3>
<p>Настоящее Пользовательское соглашение (далее — «Соглашение») регулирует отношения между вами (далее — «Пользователь») и сервисом MAXandra (далее — «Сервис», «Мы», «Наш») в отношении использования мессенджера MAXandra (далее — «Приложение»).</p>
<p>Регистрируясь и используя Приложение, вы подтверждаете, что прочитали, поняли и безоговорочно принимаете условия настоящего Соглашения. Если вы не согласны с какими-либо положениями, пожалуйста, не используйте Сервис.</p>

<h3>2. Описание сервиса</h3>
<p>MAXandra — это мессенджер для обмена текстовыми, голосовыми и видеосообщениями, создания групповых чатов, каналов и историй. Сервис предоставляется «как есть» и «как доступно» без каких-либо гарантий, явных или подразумеваемых.</p>

<h3>3. Регистрация и аккаунт</h3>
<ul>
  <li>Для использования Приложения необходимо создать аккаунт, указав имя, уникальный логин и пароль.</li>
  <li>Вы несёте полную ответственность за сохранность пароля и за все действия, совершенные под вашим аккаунтом.</li>
  <li>Вы обязуетесь предоставлять достоверные данные и не выдать себя за другое лицо.</li>
  <li>Мы сохраняем за собой право отказать в регистрации или заблокировать аккаунт без объяснения причин.</li>
</ul>

<h3>4. Контент пользователей</h3>
<ul>
  <li>Вы сохраняете права на контент, который создаёте и отправляете через Сервис.</li>
  <li>Отправляя контент, вы предоставляете нам неисключительную, мировую, бесплатную лицензию на его хранение, передачу, отображение и обработку для целей предоставления Сервиса.</li>
  <li>Запрещается публиковать и распространять контент, который:
    <ul>
      <li>нарушает законодательство РФ или международное право;</li>
      <li>содержит оскорбления, угрозы, разжигание ненависти или дискриминацию;</li>
      <li>нарушает интеллектуальную собственность третьих лиц;</li>
      <li>содержит спам, вирусы или вредоносный код;</li>
      <li>является мошенническим или вводящим в заблуждение.</li>
    </ul>
  </li>
  <li>Мы имеем право (но не обязаны) модерировать контент и удалять материалы, нарушающие настоящее Соглашение.</li>
</ul>

<h3>5. Приватность и персональные данные</h3>
<p>Обработка ваших персональных данных регулируется нашей <a href="#privacy">Политикой конфиденциальности</a>. Используя Сервис, вы соглашаетесь с сбором, хранением и обработкой ваших данных в соответствии с Политикой конфиденциальности.</p>

<h3>6. Безопасность</h3>
<ul>
  <li>Мы применяем меры технической и организационной защиты информации.</li>
  <li>Сообщения в личных чатах шифруются при передаче (TLS). Сервер имеет доступ к содержимому сообщений для синхронизации между устройствами.</li>
  <li>Вы несёте ответственность за безопасность своих устройств и паролей.</li>
  <li>Двухфакторная аутентификация (2FA) доступна для усиления защиты аккаунта.</li>
</ul>

<h3>7. Возрастные ограничения</h3>
<p>Сервис предназначен для лиц старше 14 лет (в соответствии с ФЗ-152 «О персональных данных» РФ) и 16 лет (в соответствии с GDPR ЕС). Регистрируясь, вы подтверждаете, что достигли требуемого возраста.</p>

<h3>8. Интеллектуальная собственность</h3>
<p>Все права на Приложение, его дизайн, код, бренд, логотипы и товарные знаки принадлежат MAXandra. Настоящее Соглашение не передаёт вам никаких прав на интеллектуальную собственность Сервиса, кроме права использования в соответствии с условиями.</p>

<h3>9. Ограничение ответственности</h3>
<ul>
  <li>Сервис предоставляется «как есть». Мы не гарантируем бесперебойную работу, отсутствие ошибок или совместимость с вашим оборудованием.</li>
  <li>Мы не несём ответственности за убытки, упущенную выгоду, потерю данных или косвенный ущерб, возникший в связи с использованием или невозможностью использования Сервиса.</li>
  <li>Наша совокупная ответственность по любым претензиям не превышает суммы, уплаченной вами за использование Сервиса за последние 12 месяцев (или 1000 рублей, если платежей не было).</li>
</ul>

<h3>10. Изменения Соглашения</h3>
<p>Мы можем изменять настоящее Соглашение в любое время. О изменениях мы уведомляем через Приложение или по email. Продолжение использования Сервиса после вступления изменений в силу означает их принятие.</p>

<h3>11. Прекращение действия</h3>
<ul>
  <li>Вы можете удалить свой аккаунт в настройках Приложения в любой момент.</li>
  <li>Мы можем приостановить или прекратить доступ к Сервису при нарушении условий Соглашения.</li>
  <li>При удалении аккаунта персональные данные удаляются в соответствии с Политикой конфиденциальности и законодательством.</li>
</ul>

<h3>12. Применимое право и разрешение споров</h3>
<p>Настоящее Соглашение регулируется законодательством Российской Федерации. Споры решаются путем переговоров, а при недостижении согласия — в суде по месту нахождения ответчика (в соответствии с ГПК РФ и Законом «О защите прав потребителей»).</p>

<h3>13. Контакты</h3>
<p>По вопросам, касающимся настоящего Соглашения, обращайтесь: <strong><a href="mailto:maksimstrelnikov11@gmail.com">maksimstrelnikov11@gmail.com</a></strong>. Автор проекта на GitHub: <a href="https://github.com/SnipGOAT" target="_blank" rel="noopener noreferrer">https://github.com/SnipGOAT</a>.</p>
`;

/* ============================================================
   ПОЛИТИКА КОНФИДЕНЦИАЛЬНОСТИ (Privacy Policy)
   ============================================================ */
export const PRIVACY_POLICY = `
<h2>Политика конфиденциальности MAXandra</h2>
<p><strong>Вступление в силу:</strong> 15 ноября 2026 года</p>

<h3>1. Какие данные мы собираем</h3>
<p>Мы собираем минимально необходимые данные для предоставления Сервиса:</p>
<ul>
  <li><strong>Регистрационные данные:</strong> имя, логин, email (опционально, для восстановления пароля), хеш пароля.</li>
  <li><strong>Профиль:</strong> аватар, статус, настройки приватности (время последнего входа, отчёты о прочтении).</li>
  <li><strong>Сообщения и контент:</strong> текст сообщений, медиафайлы (фото, видео, голосовые, файлы), реакции, опросы.</li>
  <li><strong>Метаданные:</strong> время создания/редактирования сообщений, ID чатов, участники, IP-адрес (для безопасности), User-Agent, время входа.</li>
  <li><strong>Технические данные:</strong> токены push-уведомлений (Web Push VAPID, FCM/APN), идентификаторы сессий, логи ошибок.</li>
  <li><strong>Cookies и локальное хранилище:</strong> настройки оформления (тема, Liquid Glass), токены сессии, локальная БД (sql.js/WASM в localStorage), контактные имена.</li>
</ul>

<h3>2. Цели обработки</h3>
<p>Данные обрабатываются для:</p>
<ul>
  <li>Создания и управления аккаунтом;</li>
  <li>Доставки и синхронизации сообщений между устройствами;</li>
  <li>Работы push-уведомлений;</li>
  <li>Обеспечения безопасности (защита от брутфорса, 2FA, управление сессиями);</li>
  <li>Выполнения правовых обязательств (ФЗ-152, GDPR);</li>
  <li>Связи с вами (письма о сбросе пароля, верификация email).</li>
</ul>

<h3>3. Правовая основа (GDPR Art. 6)</h3>
<ul>
  <li>Исполнение договора (п. 1(b)) — предоставление Сервиса;</li>
  <li>Согласие (п. 1(a)) — email для восстановления, push-уведомления, cookies аналитики (если внедряются);</li>
  <li>Законный интерес (п. 1(f)) — безопасность, предотвращение мошенничества, логи ошибок;</li>
  <li>Выполнение закона (п. 1(c)) — учёт персональных данных по ФЗ-152.</li>
</ul>

<h3>4. Передача третьим лицам</h3>
<p><strong>Мы не продаём ваши данные.</strong> Передача возможна только:</p>
<ul>
  <li>Провайдерам инфраструктуры (хостинг, CDN, email-шлюз) — по договорам о обработке данных (DPA);</li>
  <li>Firebase (Google) — для push-уведомлений на мобильных (FCM/APN);</li>
  <li>Государственным органам — только по законному основанию (судебное решение, запрос правоохранительных органов).</li>
</ul>

<h3>5. Хранение и удаление</h3>
<ul>
  <li>Данные аккаунта хранятся пока аккаунт активен.</li>
  <li>При удалении аккаунта: сообщения, медиа, настройки — удаляются в течение 30 дней (кроме анонимизированных аналитических данных).</li>
  <li>Email для восстановления — удаляется сразу при удалении аккаунта.</li>
  <li>Логи безопасности (IP, попытки входа) — хранятся до 1 года.</li>
  <li>Резервные копии БД — хранятся последние 7 ежедневных копий.</li>
</ul>

<h3>6. Ваши права (ФЗ-152 ст. 18, GDPR ст. 15–22)</h3>
<ul>
  <li><strong>Доступ:</strong> запросить копию своих данных (в настройках → «Экспорт данных»).</li>
  <li><strong>Исправление:</strong> редактировать имя, статус, аватар в профиле.</li>
  <li><strong>Удаление («забыть»):</strong> удалить аккаунт в настройках.</li>
  <li><strong>Ограничение обработки:</strong> отключить push, скрыть время входа, отчёты о прочтении.</li>
  <li><strong>Переносимость:</strong> экспорт чатов в JSON (планируется).</li>
  <li><strong>Возражение:</strong> против обработки по законному интересу (безопасность — обязательна).</li>
  <li><strong>Жалоба в Роскомнадзор / DPA ЕС</strong> при нарушении прав.</li>
</ul>

<h3>7. Cookies и локальное хранилище</h3>
<p>Мы используем:</p>
<ul>
  <li><strong>Обязательные (strictly necessary):</strong> токен сессии (localStorage/sessionStorage), локальная БД (sql.js в localStorage), CSRF-токен, настройки оформления — без них Сервис не работает.</li>
  <li><strong>Функциональные:</strong> предпочтения темы, Liquid Glass, контактные имена.</li>
  <li><strong>Push-токены:</strong> сохраняются в БД сервера для доставки уведомлений.</li>
</ul>
<p>Мы <strong>не используем</strong> рекламные/трекинговые cookies, Google Analytics, Яндекс.Метрику и прочие сторонние трекеры.</p>

<h3>8. Межграничная передача</h3>
<p>Сервер размещён в РФ (Amvera Cloud). При использовании FCM/APN токены устройств могут передаваться Google/Apple (США) — на основании стандартных договорных условий (SCC) и DPA.</p>

<h3>9. Безопасность данных</h3>
<ul>
  <li>TLS 1.2+ для всего трафика;</li>
  <li>Хеширование паролей PBKDF2-HMAC-SHA256 (600 000 итераций, соль 16 байт);</li>
  <li>JWT (HS256) для сессий, срок жизни 7 дней;</li>
  <li>Rate limiting, защита от брутфорса, блокировка после неудачных попыток;</li>
  <li>WAL-режим SQLite, синхронизация снапшотов;</li>
  <li>CSP, HSTS, X-Frame-Options, Referrer-Policy.</li>
</ul>

<h3>10. Возрастные ограничения</h3>
<p>Сервис не предназначен для детей младше 14 лет (РФ) / 16 лет (ЕС). Мы не собираем данные детей осознанно. Если вы обнаружили такие данные — напишите нам, мы удалим их.</p>

<h3>11. Изменения Политики</h3>
<p>Обновления публикуются здесь с новой датой вступления в силу. О существенных изменениях уведомляем через Приложение/email.</p>

<h3>12. Контакты по персональным данным</h3>
<p>По вопросам защиты данных и общим юридическим вопросам: <strong><a href="mailto:maksimstrelnikov11@gmail.com">maksimstrelnikov11@gmail.com</a></strong>. Автор проекта на GitHub: <a href="https://github.com/SnipGOAT" target="_blank" rel="noopener noreferrer">https://github.com/SnipGOAT</a>.</p>
`;

/* ============================================================
   КОМПОНЕНТЫ ДЛЯ ОТОБРАЖЕНИЯ ДОКУМЕНТОВ
   ============================================================ */

interface LegalDocProps {
  title: string;
  content: string;
  onClose: () => void;
  open: boolean;
  onAccept?: () => void;
  showAccept?: boolean;
  acceptLabel?: string;
}

export function LegalDocumentModal({ title, content, onClose, open, onAccept, showAccept = false, acceptLabel = "Принять" }: LegalDocProps) {
  /* Escape закрывает открытую модалку документа */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
    <ModalPortal>
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, pointerEvents: "none" }}
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      style={MODAL_BACKDROP}
      onClick={onClose}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
    >
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 8, pointerEvents: "none" }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="glass-panel rounded-[var(--radius-panel)] w-full max-w-[720px] max-h-[85dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--g-border)] sticky top-0 z-10 glass-deep rounded-t-[28px]">
              <div className="flex items-center gap-3">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--acc)]">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="16" y1="13" x2="8" y2="13" />
                    <line x1="16" y1="17" x2="8" y2="17" />
                    <polyline points="10 9 9 9 8 9" />
                  </svg>
                </span>
                <div>
                  <div className="font-display font-bold text-[17px] text-[var(--tx)]">{title}</div>
                  <div className="text-[11.5px] text-[var(--tx-dim)]">MAXandra — мессенджер</div>
                </div>
              </div>
              <button onClick={onClose} className="glass-soft rounded-xl p-2 text-[var(--tx-dim)] hover:text-[var(--tx)] hover:bg-[var(--g-hover)] control-motion" aria-label="Закрыть">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />
                </svg>
              </button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-[13.5px] leading-relaxed text-[var(--tx)] prose-custom"
              dangerouslySetInnerHTML={{ __html: content }}
            />

            {/* Footer */}
            {(showAccept || onAccept) && (
              <div className="flex items-center justify-end gap-3 px-6 pb-5 pt-3 border-t border-[var(--g-border)]">
                <button onClick={onClose} className="glass-soft rounded-xl px-5 py-2.5 text-[13px] font-bold text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer">
                  Закрыть
                </button>
                {onAccept && (
                  <GlassButton variant="primary" size="sm" onClick={onAccept}>
                    {acceptLabel}
                  </GlassButton>
                )}
              </div>
            )}
          </motion.div>
        </motion.div>
        </ModalPortal>
      )}
    </AnimatePresence>
  );
}

/* ============================================================
   КОМПОНЕНТ СОГЛАСИЯ НА COOKIE (Cookie Consent Banner)
   ============================================================ */

const COOKIE_CONSENT_KEY = "maxandra.cookieConsent.v1";

export interface CookieConsentState {
  necessary: boolean;      // всегда true
  functional: boolean;     // тема, Liquid Glass, контактные имена
  analytics: boolean;      // не используется сейчас, но зарезервировано
  marketing: boolean;      // не используется
  timestamp: number;
  version: string;
}

export function getCookieConsent(): CookieConsentState | null {
  try {
    const raw = localStorage.getItem(COOKIE_CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CookieConsentState;
    // миграция старых версий
    if (!parsed.version || parsed.version !== "1") return null;
    return parsed;
  } catch { return null; }
}

export function saveCookieConsent(consent: CookieConsentState): void {
  try {
    localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify({ ...consent, version: "1", timestamp: Date.now() }));
    if (!consent.functional) { try { localStorage.removeItem("maxandra.appearance"); } catch { /* noop */ } }
    window.dispatchEvent(new CustomEvent("maxandra:functional-consent", { detail: { functional: !!consent.functional } }));
  } catch { /* игнорируем */ }
}

export function hasCookieConsent(): boolean {
  return getCookieConsent() !== null;
}

export function CookieConsentBanner({ onAccept, onCustomize, onDecline }: {
  onAccept?: () => void;
  onCustomize?: (tab?: "privacy" | "terms") => void;
  onDecline?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [functionalOn, setFunctionalOn] = useState<boolean>(() => getCookieConsent()?.functional ?? true);
  const [showTerms, setShowTerms] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  /* Нижний отступ зависит от контекста: на экране входа таб-бара нет (16px),
     в списке — над таб-баром (84px), в открытом чате — над композером (96px). */
  const { user, tab, chatId } = useApp();
  const bottomOffset = !user
    ? "bottom-[calc(16px+env(safe-area-inset-bottom))]"
    : tab === "chats" && chatId
      ? "bottom-[calc(96px+env(safe-area-inset-bottom))]"
      : "bottom-[calc(84px+env(safe-area-inset-bottom))]";

  // Инициализация показа баннера
  useEffect(() => {
    if (hasCookieConsent()) return;
    const t = setTimeout(() => setOpen(true), 800);
    return () => clearTimeout(t);
  }, []);

  return (
    <>
    <motion.div
      initial={false}
      animate={{ opacity: open ? 1 : 0 }}
      className={`fixed ${bottomOffset} left-4 right-4 md:bottom-6 md:left-auto md:right-6 md:w-[420px] z-[95] pointer-events-auto ${open ? "" : "pointer-events-none"}`}
      transition={{ duration: 0.32, ease: "easeOut" }}
    >
      {open && (
        <div className="glass-deep rounded-[var(--radius-panel)] border border-[var(--g-border)] overflow-hidden">
        <div className="p-4 sm:p-5 space-y-4">
          {/* Compact view */}
          {!expanded && (
            <div className="flex items-start gap-3">
              <span className="glass-soft rounded-xl p-2.5 text-[var(--acc)] shrink-0 mt-0.5">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 0 0 0-16 8 8 0 0 0 0 16z" />
                  <path d="M12 6v6l4 2" />
                </svg>
              </span>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-[14px] text-[var(--tx)]">Cookies и локальное хранилище</div>
                <div className="text-[12.5px] text-[var(--tx-dim)] mt-0.5 leading-snug">
                  Мы используем обязательные cookies для работы мессенджера (сессия, кэш БД, настройки).
                  Функциональные cookies сохраняют предпочтения оформления; при отключении оформление вернётся к стандартному.
                  Мы <strong>не используем</strong> рекламные и аналитические трекеры.
                </div>
              </div>
            </div>
          )}

          {/* Expanded view */}
          {expanded && (
            <div className="space-y-3.5">
              <div className="flex items-center gap-3">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--acc)] shrink-0">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  </svg>
                </span>
                <div>
                  <div className="font-bold text-[13.5px] text-[var(--tx)]">Обязательные (всегда включены)</div>
                  <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">Токен сессии, кэш базы данных (sql.js), CSRF-защита. Без них мессенджер не работает.</div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--acc-2)] shrink-0"><IconCheck size={20} /></span>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-[13.5px] text-[var(--tx)]">Функциональные</div>
                  <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">Тема, интенсивность Liquid Glass, живой фон, контактные имена (псевдонимы контактов).</div>
                </div>
                <Toggle checked={functionalOn} onChange={setFunctionalOn} label="Функциональные cookies" />
              </div>
              <div className="flex items-center gap-3 opacity-50">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--tx-faint)] shrink-0"><IconFileText size={20} /></span>
                <div>
                  <div className="font-bold text-[13.5px] text-[var(--tx-faint)]">Аналитические (не используются)</div>
                  <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">Мы не используем Google Analytics, Яндекс.Метрику и прочие трекеры.</div>
                </div>
              </div>
              <div className="flex items-center gap-3 opacity-50">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--tx-faint)] shrink-0">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <polyline points="15 3 21 3 21 9" />
                    <line x1="10" y1="14" x2="21" y2="3" />
                  </svg>
                </span>
                <div>
                  <div className="font-bold text-[13.5px] text-[var(--tx-faint)]">Маркетинговые (не используются)</div>
                  <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">Мы не показываем рекламу и не делимся данными с рекламными сетями.</div>
                </div>
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            {!expanded ? (
              <>
                <GlassButton variant="primary" className="flex-1" onClick={() => { onAccept?.(); saveCookieConsent({ necessary: true, functional: true, analytics: false, marketing: false, timestamp: Date.now(), version: "1" }); setOpen(false); }}>
                  Принять все
                </GlassButton>
                <GlassButton variant="soft" className="flex-1" onClick={() => setExpanded(true)}>
                  Настроить
                </GlassButton>
                <GlassButton variant="soft" className="flex-1" onClick={() => { onDecline?.(); saveCookieConsent({ necessary: true, functional: false, analytics: false, marketing: false, timestamp: Date.now(), version: "1" }); setOpen(false); }}>
                  Только обязательные
                </GlassButton>
              </>
            ) : (
              <>
                <GlassButton variant="primary" className="flex-1" onClick={() => { if (functionalOn) onAccept?.(); else onDecline?.(); saveCookieConsent({ necessary: true, functional: functionalOn, analytics: false, marketing: false, timestamp: Date.now(), version: "1" }); setOpen(false); }}>
                  Сохранить выбор
                </GlassButton>
                <GlassButton variant="soft" className="flex-1" onClick={() => setExpanded(false)}>
                  Назад
                </GlassButton>
              </>
            )}
          </div>

          <div className="text-center pt-2">
            <a href="#privacy" onClick={(e) => { e.preventDefault(); onCustomize?.("privacy"); setShowPrivacy(true); }} className="text-[11.5px] text-[var(--acc)] hover:underline cursor-pointer">
              Политика конфиденциальности
            </a>
            <span className="mx-2 text-[var(--tx-faint)]">·</span>
            <a href="#terms" onClick={(e) => { e.preventDefault(); onCustomize?.("terms"); setShowTerms(true); }} className="text-[11.5px] text-[var(--acc)] hover:underline cursor-pointer">
              Пользовательское соглашение
            </a>
          </div>
        </div>
      </div>
      )}
    </motion.div>
    <LegalDocumentModal title="Политика конфиденциальности" content={PRIVACY_POLICY} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
    <LegalDocumentModal title="Пользовательское соглашение" content={TERMS_OF_SERVICE} onClose={() => setShowTerms(false)} open={showTerms} />
    </>
  );
}

/* Модалка настроек cookies (открывается из Настроек): категории с тумблерами */
export function CookieSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pushToast } = useApp();
  const [functionalOn, setFunctionalOn] = useState<boolean>(() => getCookieConsent()?.functional ?? true);
  useEffect(() => { if (open) setFunctionalOn(getCookieConsent()?.functional ?? true); }, [open]);
  if (!open) return null;
  return (
    <ModalShell onClose={onClose} width={420}>
      <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">Настройки cookies</div>
      <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
        Обязательные cookies нужны для работы мессенджера и не отключаются. Функциональные можно выключить — оформление вернётся к стандартному.
      </p>
      <div className="space-y-3.5 mb-5">
        <div className="flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="font-bold text-[13.5px] text-[var(--tx)]">Обязательные (всегда включены)</div>
            <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">Токен сессии, кэш базы данных (sql.js), CSRF-защита.</div>
          </div>
          <Toggle checked={true} onChange={() => {}} disabled label="Обязательные cookies" />
        </div>
        <div className="flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="font-bold text-[13.5px] text-[var(--tx)]">Функциональные</div>
            <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">Тема, интенсивность Liquid Glass, живой фон, контактные имена.</div>
          </div>
          <Toggle checked={functionalOn} onChange={setFunctionalOn} label="Функциональные cookies" />
        </div>
        <div className="flex items-center gap-3 opacity-50">
          <div className="flex-1 min-w-0">
            <div className="font-bold text-[13.5px] text-[var(--tx-faint)]">Аналитические и маркетинговые</div>
            <div className="text-[12px] text-[var(--tx-faint)] mt-0.5">Не используются: никаких трекеров и рекламы.</div>
          </div>
          <Toggle checked={false} onChange={() => {}} disabled label="Аналитические cookies" />
        </div>
      </div>
      <div className="flex gap-2">
        <GlassButton variant="soft" className="flex-1" onClick={onClose}>Отмена</GlassButton>
        <GlassButton variant="primary" className="flex-1" onClick={() => {
          saveCookieConsent({ necessary: true, functional: functionalOn, analytics: false, marketing: false, timestamp: Date.now(), version: "1" });
          pushToast("success", "Настройки cookies сохранены");
          onClose();
        }}>
          Сохранить
        </GlassButton>
      </div>
    </ModalShell>
  );
}