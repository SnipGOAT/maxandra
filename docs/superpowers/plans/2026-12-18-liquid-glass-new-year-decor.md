# Жидкое стекло для новогоднего декора — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Сохранить снег и гирлянду, обновив фонари до сдержанного стеклянного стиля и сделав Canvas безопасным для UI и слабых устройств.

**Architecture:** Доработать `NewYearDecorations.tsx` и текущий Canvas: запекать стеклянные фонари в небольшие кэшируемые спрайты, анимировать только их положение/небольшой масштаб, слушать указатель на `window` без отмены событий. Кадровый режим задаётся небольшим чистым helper и используется для паузы RAF, статичного reduced-motion кадра и возобновления при видимости/разморозке.

**Tech Stack:** React, TypeScript, Canvas 2D, Vitest; без новых зависимостей.

**Spec:** `docs/superpowers/specs/2026-12-18-liquid-glass-new-year-decor-design.md`

## Global Constraints

- Декор не удалять; не добавлять DOM-частицы, зависимости или новые бесконечные циклы.
- Не вызывать `preventDefault`/`stopPropagation` в обработчиках декора; декоративные слои остаются `pointer-events: none`.
- Не запускать RAF при скрытой вкладке, `bgMotion=off` или замороженном фоне; учитывать `prefers-reduced-motion`.
- Сохранить существующий предел кадров, число снежинок и ограничение backing-store пикселей.
- Не пушить, не создавать теги и не публиковать релиз.

## Review Focus

- Reduced-motion должен оставить видимый неподвижный декор: проверить режим `static`.
- Скрытие вкладки и заморозка должны остановить планирование кадров: проверить режим `paused`.
- Указатель над UI не должен отменять действие: проверить отсутствие отмены/перехвата событий и визуально пройтись по контролам.
- Возврат во вкладку/снятие заморозки возобновляет анимацию: проверить observer/listener и повторный визуальный кадр.
- Canvas остаётся ниже интерфейса и ограниченным по частоте/размеру: проверить DOM/CSS и trace при открытом чате/модалке.

---

### Task 1: Стеклянные фонари и управляемый Canvas-цикл

**Files:**
- Create: `src/lib/decorationFrameMode.ts`
- Create: `src/lib/decorationFrameMode.test.ts`
- Create: `src/lib/garlandPhysics.ts`
- Create: `src/lib/garlandPhysics.test.ts`
- Modify: `src/components/NewYearDecorations.tsx`
- Modify: `src/components/AuthScreen.tsx`
- Modify: `src/App.tsx`
- Modify: `AGENTS.md`
- Test: `src/lib/decorationFrameMode.test.ts`

**Interfaces:**
- Produces `decorationFrameMode({ hidden, reducedMotion, disabled, frozen }): "paused" | "static" | "animated"`; disabled/hidden/frozen outrank reduced motion.

- [x] Написать unit-тесты для приоритетов: disabled/hidden/frozen → `paused`, reduced-motion → `static`, обычный режим → `animated`; запустить и увидеть ожидаемый fail до появления helper.
- [x] Реализовать helper и применить его в Canvas effect: RAF слушает `visibilitychange` и `data-bg-frozen` через `MutationObserver`, отменяется при паузе, после возврата сбрасывает временные отметки; `static` рисует один кадр без физики и повторного RAF.
- [x] Заменить яркую палитру фонариков на четыре приглушённых стеклянных оттенка и один матовый металл; кэшировать форму/блик фонаря в небольших offscreen-спрайтах, оставив движение через `drawImage`.
- [x] Удалить неработающий перекрывающий interaction-layer; на `window` пассивно отслеживать pointermove/pointerdown/up, игнорируя интерактивные элементы, не отменяя событие. Сохранить контейнер и canvas с `pointer-events: none`.
- [x] Опустить splash-декор под приложение; убрать CSS-правило, которое на мобильных поднимало декор над интерфейсом.
- [x] Закрыть просвечивание гирлянды за шагомером onboarding плотной абсолютной подложкой, не меняя геометрию; подтвердить новым скриншотом.
- [x] Исправить поломку гирлянды при нажатии: вынести `stepGarland`, закрепить X-узлы, ограничить вертикальное отклонение 28 px, сделать импульс мягким; научить иголки следовать за проводом и покрыть red→green тестами.
- [x] Вернуть качество лампочек: 2× спрайты, масштаб 1, стеклянный градиент с бликами/колпачком/мягким ореолом; проверить крупным планом и в светлой теме.
- [x] Выполнить целевые тесты, `npm test`, `npm run typecheck`, `npm run build`; проверить скриншоты, клики/скролл, reduced-motion и скрытие/возврат вкладки. Сравнить эквивалентный trace, указав ограничения среды.
- [x] Добавить короткую dated-note в `AGENTS.md`; проверить `git diff --check` и оставить изменения локальными.
