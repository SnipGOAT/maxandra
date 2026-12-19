# Финальные review-фиксы редизайна

Дата: 2026-12-18
База: `add364cd91d61d2ba67cc893ea346e3c4422f1a5`

## Исправлено

- Добавлены осмысленные accessible labels к 10 `Toggle` в `SettingsScreen.tsx` и одному в `AuthScreen.tsx`. API `Toggle` и расположение контролов не менялись.
- Удалены inline фон/кромка/inset shadow пузыря. Статичный фон и border заданы через `.bubble-me`/`.bubble-other`, так что CSS fallback `.no-glass` и `data-glass="0"` больше не перекрывается inline-стилем. Сохранены фон `.bubble-other` для typing indicator и его border.
- Highlight сообщения переведён с цветного glow на `outline` без `box-shadow`; навигационные callbacks не тронуты.
- У `.glass-live` базовая заливка стала непрозрачной `var(--bg-1)`. Прозрачная `var(--g-bg)` назначается только в том же `@supports`, что включает blur 4px. Существующие low-perf/no-glass overrides сохранены.
- Удалена устаревшая фраза о `.glass::after`; добавлена dated note в `AGENTS.md`.
- Добавлены source/CSS contract tests для production `Toggle` labels, bubble fallback, highlight outline и связки `.glass-live` fallback/support rule.

## TDD: RED → GREEN

RED:

```text
npm test -- src/test/design-system.test.ts
```

Результат: exit code `1`; `src/test/design-system.test.ts (37 tests | 6 failed)`. Контрактные проверки упали на ожидаемых исходных дефектах: прозрачная заливка `.glass-live`, отсутствующий CSS фон `.bubble-me`, устаревшая фраза, отсутствующий outline highlight, inline `bubbleStyle` и unlabeled `Toggle` в `AuthScreen`.

GREEN:

```text
npm test -- src/test/design-system.test.ts
```

Результат: exit code `0`; `1 passed`, `37 passed`.

## Проверки

Команда: `npm test -- src/test/design-system.test.ts src/components/ui.test.tsx src/components/ChatParts.test.tsx`
Результат: exit code `0`; `3 passed`, `45 passed`.

Команда: `npm run typecheck`
Результат: exit code `0`; TypeScript diagnostics отсутствуют.

Команда: `npm test`
Результат: exit code `0`; `10 passed`, `117 passed`.

Команда: `npm run build`
Результат: exit code `0`; `469 modules transformed`, `✓ built in 6.51s`.

Команда: `git diff --check`
Результат: exit code `0`; ошибок whitespace нет. Git показал только предупреждения о преобразовании LF в CRLF для изменённых файлов.

## Изменённые файлы

- `AGENTS.md`
- `src/components/AuthScreen.tsx`
- `src/components/ChatParts.tsx`
- `src/components/SettingsScreen.tsx`
- `src/index.css`
- `src/test/design-system.test.ts`
- `.superpowers/sdd/2026-12-18-maxandra-chat-redesign/final-review-fix-report.md` (этот отчёт; каталог игнорируется локальным `.gitignore`)

## Self-review и ограничения

- Не менялись `Toggle` API, callbacks чата, навигация, расположение контролов, зависимости, server/CI.
- Не запускались Docker, браузер, Playwright и визуальные проверки.
- В Vitest остаётся предупреждение тестового окружения: `AudioContext ... is not a constructor` при загрузке звука из `tauri-adapter.ts`; тесты при этом проходят.
- Полный тест запускает предупреждение Vitest о deprecated `deps.inline`. Build проходит, но показывает существующие Vite warnings о смешанных static/dynamic imports в `utils.ts`, Tauri API/adapter и `calls.ts`. Эти unrelated warnings не менялись.
- Без браузерной проверки нельзя подтвердить визуальную заметность outline на реальных темах/устройствах.
