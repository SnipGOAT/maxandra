import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { GlassButton, IconFileText, IconCheck, IconBack, IconClock, IconShield, IconExternalLink, Toggle, MODAL_BACKDROP, ModalPortal, useEscapeClose } from "./ui";
import { ModalShell } from "./ChatParts";
import { useApp } from "../state/store";
import { getLanguage, useI18n } from "../lib/i18n";

import { translate as __t } from "../lib/i18n";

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

export const TERMS_OF_SERVICE_EN = `
<h2>MAXandra Terms of Service</h2>
<p><strong>Effective date:</strong> November 15, 2026</p>

<h3>1. General provisions</h3>
<p>These Terms of Service (the "Terms") govern the relationship between you (the "User") and the MAXandra service (the "Service", "we", "us", "our") regarding your use of the MAXandra messenger (the "App").</p>
<p>By registering and using the App, you confirm that you have read, understood and unconditionally accept these Terms. If you disagree with any provision, please do not use the Service.</p>

<h3>2. Service description</h3>
<p>MAXandra is a messenger for exchanging text, voice and video messages, creating group chats, channels and stories. The Service is provided "as is" and "as available" without warranties of any kind, express or implied.</p>

<h3>3. Registration and account</h3>
<ul>
  <li>To use the App, you must create an account with a name, a unique username and a password.</li>
  <li>You are fully responsible for keeping your password secure and for all actions performed under your account.</li>
  <li>You agree to provide accurate information and not impersonate any other person.</li>
  <li>We reserve the right to refuse registration or block an account without giving reasons.</li>
</ul>

<h3>4. User content</h3>
<ul>
  <li>You retain ownership of the content you create and send through the Service.</li>
  <li>By sending content, you grant us a non-exclusive, worldwide, royalty-free license to store, transmit, display and process it for the purpose of providing the Service.</li>
  <li>You may not publish or distribute content that:
    <ul>
      <li>violates the laws of the Russian Federation or international law;</li>
      <li>contains insults, threats, hate speech or discrimination;</li>
      <li>infringes third-party intellectual property;</li>
      <li>contains spam, viruses or malicious code;</li>
      <li>is fraudulent or misleading.</li>
    </ul>
  </li>
  <li>We have the right (but not the obligation) to moderate content and remove materials that violate these Terms.</li>
</ul>

<h3>5. Privacy and personal data</h3>
<p>The processing of your personal data is governed by our <a href="#privacy">Privacy Policy</a>. By using the Service, you agree to the collection, storage and processing of your data in accordance with the Privacy Policy.</p>

<h3>6. Security</h3>
<ul>
  <li>We apply technical and organizational measures to protect information.</li>
  <li>Private chat messages are encrypted in transit (TLS). The server can access message content to sync it across devices.</li>
  <li>You are responsible for the security of your devices and passwords.</li>
  <li>Two-factor authentication (2FA) is available to strengthen your account security.</li>
</ul>

<h3>7. Age restrictions</h3>
<p>The Service is intended for persons over 14 years of age (under Russian Federal Law No. 152-FZ "On Personal Data") and 16 years of age (under the EU GDPR). By registering, you confirm that you have reached the required age.</p>

<h3>8. Intellectual property</h3>
<p>All rights to the App, its design, code, brand, logos and trademarks belong to MAXandra. These Terms do not grant you any intellectual property rights in the Service other than the right to use it in accordance with the Terms.</p>

<h3>9. Limitation of liability</h3>
<ul>
  <li>The Service is provided "as is". We do not guarantee uninterrupted operation, absence of errors or compatibility with your equipment.</li>
  <li>We are not liable for losses, lost profits, data loss or indirect damages arising from the use of or inability to use the Service.</li>
  <li>Our aggregate liability for any claims shall not exceed the amount you paid for the Service over the last 12 months (or 1,000 rubles if no payments were made).</li>
</ul>

<h3>10. Changes to the Terms</h3>
<p>We may modify these Terms at any time. We will notify you of changes through the App or by email. Continued use of the Service after changes take effect constitutes acceptance of those changes.</p>

<h3>11. Termination</h3>
<ul>
  <li>You may delete your account in the App settings at any time.</li>
  <li>We may suspend or terminate access to the Service if these Terms are violated.</li>
  <li>When an account is deleted, personal data is deleted in accordance with the Privacy Policy and applicable law.</li>
</ul>

<h3>12. Governing law and dispute resolution</h3>
<p>These Terms are governed by the laws of the Russian Federation. Disputes shall be resolved through negotiation and, if no agreement is reached, in a court at the defendant's place of residence (in accordance with the Russian Civil Procedure Code and the Consumer Rights Protection Law).</p>

<h3>13. Contacts</h3>
<p>For questions about these Terms, contact: <strong><a href="mailto:maksimstrelnikov11@gmail.com">maksimstrelnikov11@gmail.com</a></strong>. Project author on GitHub: <a href="https://github.com/SnipGOAT" target="_blank" rel="noopener noreferrer">https://github.com/SnipGOAT</a>.</p>
`;

export const PRIVACY_POLICY_EN = `
<h2>MAXandra Privacy Policy</h2>
<p><strong>Effective date:</strong> November 15, 2026</p>

<h3>1. What data we collect</h3>
<p>We collect the minimum data necessary to provide the Service:</p>
<ul>
  <li><strong>Registration data:</strong> name, username, email (optional, for password recovery), password hash.</li>
  <li><strong>Profile:</strong> avatar, status, privacy settings (last seen time, read receipts).</li>
  <li><strong>Messages and content:</strong> message text, media files (photos, videos, voice messages, files), reactions, polls.</li>
  <li><strong>Metadata:</strong> message creation/edit time, chat IDs, participants, IP address (for security), User-Agent, sign-in time.</li>
  <li><strong>Technical data:</strong> push notification tokens (Web Push VAPID, FCM/APN), session IDs, error logs.</li>
  <li><strong>Cookies and local storage:</strong> appearance settings (theme, Liquid Glass), session tokens, local database (sql.js/WASM in localStorage), contact names.</li>
</ul>

<h3>2. Purposes of processing</h3>
<p>Data is processed for:</p>
<ul>
  <li>Creating and managing your account;</li>
  <li>Delivering and syncing messages across devices;</li>
  <li>Operating push notifications;</li>
  <li>Ensuring security (brute-force protection, 2FA, session management);</li>
  <li>Fulfilling legal obligations (152-FZ, GDPR);</li>
  <li>Communicating with you (password reset emails, email verification).</li>
</ul>

<h3>3. Legal basis (GDPR Art. 6)</h3>
<ul>
  <li>Performance of a contract (Art. 6(1)(b)) — providing the Service;</li>
  <li>Consent (Art. 6(1)(a)) — recovery email, push notifications, analytics cookies (if introduced);</li>
  <li>Legitimate interest (Art. 6(1)(f)) — security, fraud prevention, error logs;</li>
  <li>Compliance with legal obligations (Art. 6(1)(c)) — personal data records under 152-FZ.</li>
</ul>

<h3>4. Third-party sharing</h3>
<p><strong>We do not sell your data.</strong> Sharing is possible only:</p>
<ul>
  <li>With infrastructure providers (hosting, CDN, email gateway) under data processing agreements (DPA);</li>
  <li>With Firebase (Google) for mobile push notifications (FCM/APN);</li>
  <li>With government authorities — only on a lawful basis (court order or law enforcement request).</li>
</ul>

<h3>5. Storage and deletion</h3>
<ul>
  <li>Account data is stored while the account is active.</li>
  <li>When an account is deleted: messages, media and settings are deleted within 30 days (except anonymized analytics data).</li>
  <li>Recovery email is deleted immediately when the account is deleted.</li>
  <li>Security logs (IP, sign-in attempts) are stored for up to 1 year.</li>
  <li>Database backups retain the last 7 daily copies.</li>
</ul>

<h3>6. Your rights (152-FZ Art. 18, GDPR Arts. 15-22)</h3>
<ul>
  <li><strong>Access:</strong> request a copy of your data (Settings → "Export data").</li>
  <li><strong>Rectification:</strong> edit your name, status and avatar in your profile.</li>
  <li><strong>Erasure ("right to be forgotten"):</strong> delete your account in Settings.</li>
  <li><strong>Restriction of processing:</strong> disable push notifications, hide your last seen time, disable read receipts.</li>
  <li><strong>Portability:</strong> export chats as JSON (planned).</li>
  <li><strong>Objection:</strong> to processing based on legitimate interest (security processing is mandatory).</li>
  <li><strong>Complaint to Roskomnadzor or an EU DPA</strong> if your rights are violated.</li>
</ul>

<h3>7. Cookies and local storage</h3>
<p>We use:</p>
<ul>
  <li><strong>Strictly necessary:</strong> session token (localStorage/sessionStorage), local DB (sql.js in localStorage), CSRF token, appearance settings — the Service cannot work without them.</li>
  <li><strong>Functional:</strong> theme preferences, Liquid Glass, contact names.</li>
  <li><strong>Push tokens:</strong> stored in the server database to deliver notifications.</li>
</ul>
<p>We <strong>do not use</strong> advertising or tracking cookies, Google Analytics, Yandex Metrica or other third-party trackers.</p>

<h3>8. Cross-border transfers</h3>
<p>The server is located in Russia (Amvera Cloud). When FCM/APN are used, device tokens may be transferred to Google/Apple (USA) under standard contractual clauses (SCC) and a DPA.</p>

<h3>9. Data security</h3>
<ul>
  <li>TLS 1.2+ for all traffic;</li>
  <li>PBKDF2-HMAC-SHA256 password hashing (600,000 iterations, 16-byte salt);</li>
  <li>JWT (HS256) for sessions, 7-day lifetime;</li>
  <li>Rate limiting, brute-force protection, blocking after failed attempts;</li>
  <li>SQLite WAL mode, snapshot synchronization;</li>
  <li>CSP, HSTS, X-Frame-Options, Referrer-Policy.</li>
</ul>

<h3>10. Age restrictions</h3>
<p>The Service is not intended for children under 14 (Russia) or 16 (EU). We do not knowingly collect data from children. If you discover such data, contact us and we will delete it.</p>

<h3>11. Changes to this Policy</h3>
<p>Updates are published here with a new effective date. We will notify you of material changes through the App or by email.</p>

<h3>12. Personal data contacts</h3>
<p>For data protection and general legal questions: <strong><a href="mailto:maksimstrelnikov11@gmail.com">maksimstrelnikov11@gmail.com</a></strong>. Project author on GitHub: <a href="https://github.com/SnipGOAT" target="_blank" rel="noopener noreferrer">https://github.com/SnipGOAT</a>.</p>
`;

export function termsOfServiceText(): string {
  return getLanguage() === "en" ? TERMS_OF_SERVICE_EN : TERMS_OF_SERVICE;
}

export function privacyPolicyText(): string {
  return getLanguage() === "en" ? PRIVACY_POLICY_EN : PRIVACY_POLICY;
}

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

export function LegalDocumentModal({ title, content, onClose, open, onAccept, showAccept = false, acceptLabel = __t("Принять") }: LegalDocProps) {
  /* Escape закрывает открытую модалку документа */
  useEscapeClose(open, onClose);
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
                  <IconFileText size={22} />
                </span>
                <div>
                  <div className="font-display font-bold text-[17px] text-[var(--tx)]">{title}</div>
                  <div className="text-[11.5px] text-[var(--tx-dim)]">{__t("MAXandra — мессенджер")}</div>
                </div>
              </div>
              <button onClick={onClose} className="glass-soft rounded-xl p-2 text-[var(--tx-dim)] hover:text-[var(--tx)] hover:bg-[var(--g-hover)] control-motion" aria-label={__t("Закрыть")}>
                <IconBack size={20} />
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
                  {__t("Закрыть")}</button>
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
  const { t } = useI18n();
  const bottomOffset = !user
    ? "bottom-[calc(16px+env(safe-area-inset-bottom))]"
    : tab === "chats" && chatId
      ? "bottom-[calc(96px+env(safe-area-inset-bottom))]"
      : "bottom-[calc(84px+env(safe-area-inset-bottom))]";

  // Инициализация показа баннера
  useEffect(() => {
    if (hasCookieConsent()) return;
    const timer = setTimeout(() => setOpen(true), 800);
    return () => clearTimeout(timer);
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
                  <IconClock size={20} />
              </span>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-[14px] text-[var(--tx)]">{t("Cookies и локальное хранилище")}</div>
                <div className="text-[12.5px] text-[var(--tx-dim)] mt-0.5 leading-snug">
                  {t("Мы используем обязательные cookies для работы мессенджера (сессия, кэш БД, настройки). Функциональные cookies сохраняют предпочтения оформления; при отключении оформление вернётся к стандартному.")}
                  {" "}{t("Мы")} <strong>{t("не используем")}</strong> {t("рекламные и аналитические трекеры.")}
                </div>
              </div>
            </div>
          )}

          {/* Expanded view */}
          {expanded && (
            <div className="space-y-3.5">
              <div className="flex items-center gap-3">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--acc)] shrink-0">
                  <IconShield size={20} />
                </span>
                <div>
                  <div className="font-bold text-[13.5px] text-[var(--tx)]">{t("Обязательные (всегда включены)")}</div>
                  <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">{t("Токен сессии, кэш базы данных (sql.js), CSRF-защита. Без них мессенджер не работает.")}</div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--acc-2)] shrink-0"><IconCheck size={20} /></span>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-[13.5px] text-[var(--tx)]">{t("Функциональные")}</div>
                  <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">{t("Тема, интенсивность Liquid Glass, живой фон, контактные имена (псевдонимы контактов).")}</div>
                </div>
                <Toggle checked={functionalOn} onChange={setFunctionalOn} label={t("Функциональные cookies")} />
              </div>
              <div className="flex items-center gap-3 opacity-50">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--tx-faint)] shrink-0"><IconFileText size={20} /></span>
                <div>
                  <div className="font-bold text-[13.5px] text-[var(--tx-faint)]">{t("Аналитические (не используются)")}</div>
                  <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">{t("Мы не используем Google Analytics, Яндекс.Метрику и прочие трекеры.")}</div>
                </div>
              </div>
              <div className="flex items-center gap-3 opacity-50">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--tx-faint)] shrink-0">
                  <IconExternalLink size={20} />
                </span>
                <div>
                  <div className="font-bold text-[13.5px] text-[var(--tx-faint)]">{t("Маркетинговые (не используются)")}</div>
                  <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">{t("Мы не показываем рекламу и не делимся данными с рекламными сетями.")}</div>
                </div>
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            {!expanded ? (
              <>
                <GlassButton variant="primary" className="flex-1" onClick={() => { onAccept?.(); saveCookieConsent({ necessary: true, functional: true, analytics: false, marketing: false, timestamp: Date.now(), version: "1" }); setOpen(false); }}>
                  {t("Принять все")}
                </GlassButton>
                <GlassButton variant="soft" className="flex-1" onClick={() => setExpanded(true)}>
                  {t("Настроить")}
                </GlassButton>
                <GlassButton variant="soft" className="flex-1" onClick={() => { onDecline?.(); saveCookieConsent({ necessary: true, functional: false, analytics: false, marketing: false, timestamp: Date.now(), version: "1" }); setOpen(false); }}>
                  {t("Только обязательные")}
                </GlassButton>
              </>
            ) : (
              <>
                <GlassButton variant="primary" className="flex-1" onClick={() => { if (functionalOn) onAccept?.(); else onDecline?.(); saveCookieConsent({ necessary: true, functional: functionalOn, analytics: false, marketing: false, timestamp: Date.now(), version: "1" }); setOpen(false); }}>
                  {t("Сохранить выбор")}
                </GlassButton>
                <GlassButton variant="soft" className="flex-1" onClick={() => setExpanded(false)}>
                  {t("Назад")}
                </GlassButton>
              </>
            )}
          </div>

          <div className="text-center pt-2">
            <a href="#privacy" onClick={(e) => { e.preventDefault(); onCustomize?.("privacy"); setShowPrivacy(true); }} className="text-[11.5px] text-[var(--acc)] hover:underline cursor-pointer">
              {t("Политика конфиденциальности")}
            </a>
            <span className="mx-2 text-[var(--tx-faint)]">·</span>
            <a href="#terms" onClick={(e) => { e.preventDefault(); onCustomize?.("terms"); setShowTerms(true); }} className="text-[11.5px] text-[var(--acc)] hover:underline cursor-pointer">
              {t("Пользовательское соглашение")}
            </a>
          </div>
        </div>
      </div>
      )}
    </motion.div>
    <LegalDocumentModal title={t("Политика конфиденциальности")} content={privacyPolicyText()} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
    <LegalDocumentModal title={t("Пользовательское соглашение")} content={termsOfServiceText()} onClose={() => setShowTerms(false)} open={showTerms} />
    </>
  );
}

/* Модалка настроек cookies (открывается из Настроек): категории с тумблерами */
export function CookieSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pushToast } = useApp();
  const { t } = useI18n();
  const [functionalOn, setFunctionalOn] = useState<boolean>(() => getCookieConsent()?.functional ?? true);
  useEffect(() => { if (open) setFunctionalOn(getCookieConsent()?.functional ?? true); }, [open]);
  if (!open) return null;
  return (
    <ModalShell onClose={onClose} width={420}>
      <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">{t("Настройки cookies")}</div>
      <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
        {t("Обязательные cookies нужны для работы мессенджера и не отключаются. Функциональные можно выключить — оформление вернётся к стандартному.")}
      </p>
      <div className="space-y-3.5 mb-5">
        <div className="flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="font-bold text-[13.5px] text-[var(--tx)]">{t("Обязательные (всегда включены)")}</div>
            <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">{t("Токен сессии, кэш базы данных (sql.js), CSRF-защита.")}</div>
          </div>
          <Toggle checked={true} onChange={() => {}} disabled label={t("Обязательные cookies")} />
        </div>
        <div className="flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="font-bold text-[13.5px] text-[var(--tx)]">{t("Функциональные")}</div>
            <div className="text-[12px] text-[var(--tx-dim)] mt-0.5">{t("Тема, интенсивность Liquid Glass, живой фон, контактные имена.")}</div>
          </div>
          <Toggle checked={functionalOn} onChange={setFunctionalOn} label={t("Функциональные cookies")} />
        </div>
        <div className="flex items-center gap-3 opacity-50">
          <div className="flex-1 min-w-0">
            <div className="font-bold text-[13.5px] text-[var(--tx-faint)]">{t("Аналитические и маркетинговые")}</div>
            <div className="text-[12px] text-[var(--tx-faint)] mt-0.5">{t("Не используются: никаких трекеров и рекламы.")}</div>
          </div>
          <Toggle checked={false} onChange={() => {}} disabled label={t("Аналитические cookies")} />
        </div>
      </div>
      <div className="flex gap-2">
        <GlassButton variant="soft" className="flex-1" onClick={onClose}>{t("Отмена")}</GlassButton>
        <GlassButton variant="primary" className="flex-1" onClick={() => {
          saveCookieConsent({ necessary: true, functional: functionalOn, analytics: false, marketing: false, timestamp: Date.now(), version: "1" });
          pushToast("success", t("Настройки cookies сохранены"));
          onClose();
        }}>
          {t("Сохранить")}
        </GlassButton>
      </div>
    </ModalShell>
  );
}