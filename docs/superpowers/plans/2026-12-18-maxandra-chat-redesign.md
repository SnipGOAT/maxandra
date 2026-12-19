# MAXandra Chat Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ввести утверждённую ink-палитру, спокойные общие контролы и экономное контролируемое стекло в интерфейсе MAXandra и экране чата.

**Architecture:** Существующие CSS-переменные остаются единственным источником цветовой темы; к ним добавляются только используемые motion/radius tokens. Общие `.glass*` становятся статичными поверхностями, а отдельный `.glass-live` применяется лишь к шапке и композеру чата. Контролы используют локальные классы/переменные и сохраняют существующие React API.

**Tech Stack:** React 18, TypeScript, Tailwind CSS 4, CSS variables, Framer Motion, Vitest + Testing Library, Vite.

**Spec:** `docs/superpowers/specs/2026-12-18-maxandra-chat-redesign-design.md`

## Global Constraints

- Не менять новогоднюю шапку логотипа, гирлянду, снег, анимацию и связанные компоненты.
- Не переделывать остальные экраны, функции, навигацию, сетевой протокол или состояние сообщений.
- Не добавлять зависимости, новые визуальные украшения, glow-эффекты и градиенты в целевых поверхностях.
- Blur не применять внутри сообщений, включая медиа-кнопки/бейджи; `.glass-live` ограничить неподвижными шапкой и композером чата, максимум 4px.
- `html[data-perf="low"]` отключает blur у `.glass-live`; базовая поверхность остаётся читаемой без поддержки `backdrop-filter`.
- Удалить `transition-all` и движение бегунка через `left` только в обновляемых `GlassButton` и `Toggle`; бегунок переключателя перемещать `transform`.
- Не менять поведение отправки, редактирования, ответа, реакций, медиа, записи и автосохранения черновика.
- Docker и браузерные проверки не запускать; не объявлять улучшение FPS доказанным без замеров.
- Сохранить посторонние пользовательские изменения в рабочем дереве; не менять `.github/workflows/*` и `server/*`.

## Review Focus

- Каждая из пяти тем должна иметь закреплённые фоновые и акцентные значения, слабый текст должен иметь контраст не ниже 4.5:1 на всех трёх поверхностях, а акценты — на поверхностях темы. **Проверка:** `src/test/design-system.test.ts` проверяет значения токенов и рассчитанные коэффициенты.
- При `data-perf="low"` и при отсутствии поддержки `backdrop-filter` панели должны оставаться плотными и читаемыми. **Проверка:** тест контрактов `.glass-live` проверяет базовую заливку и отключение blur в low-perf.
- Настройка «Прозрачные панели» должна продолжать отключать живой blur, не ломая статичные поверхности. **Проверка:** CSS-тест проверяет правило для `.no-glass`/`data-glass="0"`.
- Кнопка переключателя должна сохранять доступную роль/состояние и сообщать новое значение, а бегунок — перемещаться без layout-анимации. **Проверка:** `src/components/ui.test.tsx`.
- После удаления entrance-анимации сообщения должны сохранять текст, reply/reaction callbacks и свайп на прежнем внутреннем контейнере. **Проверка:** `src/components/ChatParts.test.tsx` проверяет текст и callbacks; сырьевой контракт в `src/test/design-system.test.ts` проверяет отсутствие root entrance-анимации/inline media blur и сохранение swipe handlers на bubble.

---

### Task 1: Утверждённая палитра и токены тем

**Files:**
- Modify: `src/index.css`
- Modify: `src/components/SettingsScreen.tsx`
- Create: `src/test/design-system.test.ts`

**Interfaces:**
- Сохранить существующие селекторы темы `.app-root`, `.app-root[data-theme="emerald|sunset|amethyst"]` и `.app-root.theme-light`; настройки в `store.tsx` не менять.
- Использовать значения палитры из раздела «Дизайн-токены» в спецификации, включая `--acc-ink`.
- Обновить `THEME_SWATCHES` под те же цвета `bg-0/bg-2`; `auto` продолжает показывать половины midnight/light.

- [ ] **Step 1: Добавить падающий тест значений и контраста**

Создать `src/test/design-system.test.ts`, импортирующий `src/index.css?raw`. Извлечь значения CSS-переменных из правил пяти тем и проверить точные значения `--bg-0/1/2`, `--acc/2`, `--acc-ink`; рассчитать относительную яркость по WCAG и проверить минимум 4.5:1 для `--tx-faint` на `--bg-0/1/2`, обоих акцентов на каждой из трёх поверхностей темы и `--acc-ink` на каждом конце акцентной заливки.

- [ ] **Step 2: Запустить тест и подтвердить, что он падает на текущей палитре**

Run: `npm test -- src/test/design-system.test.ts`
Expected: FAIL на несовпадающих палитрах/контрасте исходных тем.

- [ ] **Step 3: Реализовать палитру и превью тем**

В `src/index.css` задать значения из спецификации, в том числе нейтральные текстовые роли (`#EEF5F7`, `#B0C0C9`, `#8C9DA6` для тёмных тем; `#15252D`, `#50636B`, `#5F7077` для light). В `SettingsScreen.tsx` синхронизировать фоновые swatch-значения со спецификацией. Не менять токены волн/новогодних декораций.

- [ ] **Step 4: Повторно запустить тест палитры**

Run: `npm test -- src/test/design-system.test.ts`
Expected: PASS для пяти тем и всех указанных проверок контраста.

- [ ] **Step 5: Зафиксировать отдельный законченный шаг**

Создать коммит только для `src/index.css`, `src/components/SettingsScreen.tsx` и `src/test/design-system.test.ts`; не включать уже изменённые посторонние файлы.

### Task 2: Статичные стеклянные поверхности и доступные контролы

**Files:**
- Modify: `src/index.css`
- Modify: `src/components/ui.tsx`
- Create: `src/components/ui.test.tsx`
- Extend: `src/test/design-system.test.ts`

**Interfaces:**
- Добавить `.glass-live` как opt-in класс; оставить существующие `.glass`, `.glass-soft`, `.glass-deep`, `.glass-flat` имена, чтобы остальные экраны не требовали массовой правки.
- Добавить только используемые токены `--motion-ease`, `--motion-fast`, `--radius-control`, `--radius-card`, `--radius-panel`.
- Не менять сигнатуры `GlassButton({ variant, size, className, ...rest })` и `Toggle({ checked, onChange, label })`.

- [ ] **Step 1: Дополнить CSS-контракт тестами**

В `src/test/design-system.test.ts` проверить, что базовые `.glass*` не задают положительный blur и не используют gradient-заливки, `.glass-live` имеет статичную базовую заливку и blur максимум 4px, `data-perf="low"` отключает filter, а `no-glass`/`data-glass="0"` отключают его независимо от устройства. Проверить, что правила `.bubble-me/.bubble-other` не содержат `blur(...)`.

- [ ] **Step 2: Запустить контрактный тест и подтвердить, что он падает**

Run: `npm test -- src/test/design-system.test.ts`
Expected: FAIL на текущем blur в `.glass*` и отсутствующем `.glass-live`.

- [ ] **Step 3: Написать тесты поведения `GlassButton` и `Toggle`**

Создать `src/components/ui.test.tsx` с Testing Library. Проверить, что `GlassButton` остаётся доступной кнопкой и принимает `disabled`, а `Toggle` имеет `role="switch"`, корректный `aria-checked`, вызывает `onChange` с инвертированным значением и меняет только `transform` бегунка при переключении.

- [ ] **Step 4: Запустить тест компонентов**

Run: `npm test -- src/components/ui.test.tsx`
Expected: PASS на текущей семантике; CSS-контракт из Task 2 остаётся красным до реализации.

- [ ] **Step 5: Реализовать поверхности и контролы**

В `src/index.css` заменить `--g-bg*` градиенты на статичные `color-mix`-заливки, сделать `.glass*` плоскими поверхностями с тихой кромкой, удалить `.glass::after` и большие/inset highlights. Добавить `.glass-live` с fallback-заливкой и blur 4px только при обычной производительности и включённой настройке стекла; удалить мобильные/low-perf правила, возвращающие blur общим классам; добавить отключение `.glass-live` для `.no-glass`, `data-glass="0"` и `data-perf="low"`. Добавить focus-visible outline и поддержку reduced-motion для нового control motion-класса.

В `src/components/ui.tsx` заменить `transition-all` на указанный motion-токенизированный переход свойств цвета/фона/границы/opacity/transform. Заменить градиентную/теневую primary-заливку на однотонный `var(--acc)`, danger — на спокойную однотонную красную заливку без glow. В `Toggle` использовать однотонный акцент, видимый focus-visible, а положение бегунка рассчитывать через `translateX(22px)` вместо `left`.

- [ ] **Step 6: Проверить тесты CSS-контрактов и компонентов**

Run: `npm test -- src/test/design-system.test.ts src/components/ui.test.tsx`
Expected: PASS; поиск в `ui.tsx` не находит `transition-all` или анимируемый `left`.

- [ ] **Step 7: Зафиксировать отдельный законченный шаг**

Создать коммит только для файлов Task 2.

### Task 3: Применить контролируемое стекло к чату

**Files:**
- Modify: `src/components/ChatView.tsx`
- Modify: `src/components/ChatParts.tsx`
- Create: `src/components/ChatParts.test.tsx`
- Extend: `src/test/design-system.test.ts`
- Optional modify: `src/test/setup.tsx` only if a local Framer Motion mock adjustment is necessary for the focused Bubble test.

**Interfaces:**
- `.glass-live` применить только к шапке чата и основной панели композера; popover, меню, закреплённая панель и лента остаются на статичных `.glass*`.
- Сохранить `BubbleProps` без изменений; gesture/реакции/медиа продолжают работать через существующие callback-и.

- [ ] **Step 1: Добавить тест текстового сообщения и callback ответа**

Создать `src/components/ChatParts.test.tsx`, отрендерить простой текстовый `Bubble` с минимальным валидным `MessageRow` и проверить текст, callback ответа по кнопке цитаты и callback реакции из пикера. В `src/test/design-system.test.ts` импортировать `ChatParts.tsx?raw` и проверить, что root-обёртка `.cv-bubble` больше не передаёт `initial`/`animate`, в файле нет inline `backdropFilter`, а `.cv-bubble` сохраняет `onPointerDown`, `onPointerUp` и внутренний `style={swipeStyle}`. Не тестировать геометрию скриншотом.

- [ ] **Step 2: Запустить тест и подтвердить красный сценарий**

Run: `npm test -- src/test/design-system.test.ts src/components/ChatParts.test.tsx`
Expected: поведенческий тест проходит на текущей реализации, а сырьевой контракт падает только на root entrance-анимации и inline media blur.

- [ ] **Step 3: Обновить поверхности чата**

В `ChatView.tsx` применить `.glass-live` к шапке и основной оболочке textarea-композера; основную кнопку отправки сделать однотонной и без крупной тени. Использовать значения радиусов и control-motion, заданные в Task 2, там, где они заменяют классы целевых поверхностей. В `ChatParts.tsx` заменить градиент исходящего пузыря на статичную `color-mix`-заливку фирменного акцента, входящий пузырь — на статичную нейтральную ink-поверхность; оставить тонкую кромку, убрать крупные тени. Заменить статичными фонами все inline blur у медиа-кнопок и бейджей в `ChatParts.tsx`. Снять только начальную entrance-анимацию корневого сообщения, оставив свайп, highlight, picker и короткие реакции.

- [ ] **Step 4: Повторно запустить тест сообщения**

Run: `npm test -- src/test/design-system.test.ts src/components/ChatParts.test.tsx`
Expected: PASS для текста и действия ответа, сырьевой контракт подтверждает отсутствие entrance-анимации и inline blur.

- [ ] **Step 5: Проверить контракт новых CSS-классов**

Run: `npm test -- src/test/design-system.test.ts`
Expected: PASS на CSS и ChatParts source contracts.

- [ ] **Step 6: Проверить границы изменений чата**

Вручную проверить diff: `glass-live` находится только на шапке и основном композере `ChatView`, в `ChatParts.tsx` нет inline blur, поведение чата не менялось.

- [ ] **Step 7: Зафиксировать отдельный законченный шаг**

Создать коммит только для файлов Task 3.

### Task 4: Документация проекта и итоговая проверка

**Files:**
- Modify: `AGENTS.md`
- Verify: только согласованные UI-файлы и тесты предыдущих задач

**Interfaces:**
- Добавить в `AGENTS.md` краткую запись о дизайн-токенах, лимите live blur и затронутых файлах, не перезаписывая существующее содержимое.
- Не менять версии, CI, Docker, зависимости или сервер.

- [ ] **Step 1: Обновить проектную документацию**

Добавить краткое dated-note в `AGENTS.md`: ink-палитра пяти тем, static `.glass*`/ограниченный `.glass-live`, control-motion и место спецификации. Сохранить существующие незакоммиченные правки файла.

- [ ] **Step 2: Выполнить целевые тесты**

Run: `npm test -- src/test/design-system.test.ts src/components/ui.test.tsx src/components/ChatParts.test.tsx`
Expected: PASS для всех новых тестов.

- [ ] **Step 3: Проверить TypeScript**

Run: `npm run typecheck`
Expected: exit code 0.

- [ ] **Step 4: Выполнить полный набор unit-тестов**

Run: `npm test`
Expected: все текущие и новые Vitest-тесты проходят.

- [ ] **Step 5: Собрать production bundle**

Run: `npm run build`
Expected: production build завершается успешно.

- [ ] **Step 6: Выполнить статический scope-check**

Проверить diff: нет изменений новогоднего слоя, `store.tsx`, backend, CI, сетевых/сообщенческих контрактов и зависимостей; положительный `backdrop-filter` в целевых CSS/компонентах встречается только в `.glass-live` и не выше 4px; в `ChatParts.tsx` inline blur отсутствует; low-perf/no-glass отключают live blur; у целевых контролов нет `transition-all`, бегунок использует transform.

- [ ] **Step 7: Зафиксировать документацию и проверки**

Создать коммит только для `AGENTS.md`; не объединять его с посторонними незакоммиченными изменениями.

## Выполнение и ограничения окружения

- Перед выполнением плана создать отдельный worktree по правилам проекта и перенести в него только согласованные spec/plan; не включать посторонние незакоммиченные изменения пользователя.
- Не публиковать, не создавать release/tag и не запускать push без отдельной просьбы.
- Не запускать Docker, Playwright, системный браузер или ручные браузерные тесты на этом этапе.
- Если тест `ChatParts` требует изменения глобального Framer Motion mock, изменить только минимально необходимую строку в `src/test/setup.tsx`; не менять поведение mock для других элементов.
