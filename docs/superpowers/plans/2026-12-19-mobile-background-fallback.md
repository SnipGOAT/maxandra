# План: fallback фона для старых мобильных браузеров

1. **Регрессионный тест (RED)** — в `src/test/design-system.test.ts` проверить наличие непрозрачной заливки страницы/корня и fallback `.liquid-bg` без `color-mix()`. Запустить целевой Vitest-тест и убедиться, что он падает на исходном CSS.
2. **Минимальная CSS-правка (GREEN)** — в `src/index.css` задать базовый цвет для `html`, `body` и `.app-root`, простой theme-aware градиент для `.liquid-bg`, затем сохранить нынешний многослойный фон как enhancement за `@supports (color: color-mix(in srgb, black, white))`. Не менять панели и пузыри.
3. **Документация** — добавить краткую запись об исправлении в `AGENTS.md`.
4. **Проверка** — целевой тест, `npm run typecheck`, `npm test`, `npm run build`; визуальный smoke в desktop/mobile и в браузерном контексте без `color-mix()`. Затем проверить существующие black-box-наборы, публичный `/api/health`, сборки web/Android/iOS/Tauri через release workflow без публикации и наличие в них публичного API URL.
5. **Публикация** — только после успешных проверок: отправить проверенный коммит в `origin/main`, удалить старый тег и релиз `v2.0.0`, создать новый `v2.0.0`, проверить завершение release workflow и опубликованные ассеты.

**Границы:** worktree `fix/mobile-background-fallback`; API и сервер не меняются. Если release workflow dispatch не позволяет проверить реальные platform artifacts без публикации, остановиться и сообщить, что именно осталось непроверенным до push/tag.
