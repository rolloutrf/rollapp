# 30 Запуск и эксплуатация

[Клиент](../../src/modules/runtime/) · [Сервер](../../server/modules/runtime/)

**В коде.** Клиентский API-транспорт, Express, PostgreSQL, конфигурация и проверка схемы, production health, dev keepalive, Docker, CI/CD, внешние фоновые задачи. Runtime также владеет подключением приватной папки Яндекс Диска после единого OAuth-входа и очередью копии аккаунта. `/api/healthz` связывает проверку живого сервиса с настроенной БД.

**Владение.** Платформа предоставляет конфигурацию, `query/transaction`, формат ошибок, маршрутизацию, обработку запросов и жизненный цикл процессов. Политики данных и операции остаются у модулей. Секреты читаются существующими путями, клиенту отдаётся минимальная конфигурация.

**Подключение.** Передавайте серверной регистрации модуля зависимости явно, как в `registerPlanningRoutes` и `registerCdekRoutes`. Клиент использует общий API-транспорт. В live-проверке держите настроенный production PostgreSQL по TLS и read-only verify на старте. Следуйте отдельной процедуре для миграций, бэкфиллов и операторских импортов.
Установленная схема защищённых сделок проверяется и при выключенных продажах.
Health подтверждает флаг защищённого расчёта из шаблона вместе с SHA.
Флаг `notificationsWorker` подтверждает недавнюю обработку запроса eve. Выпуск оповещений использует тот же проверенный образ и отдельный сервис Compose. [Контракт оповещений](../notifications.md)

**Приёмка.** Штатная проверка схемы без записи, понятная ошибка недоступности, активный dev keepalive, health с ожидаемым SHA после релиза и проверка затронутого UI на production API. Используйте `npm test`, `npm run check:release` и последовательность выпуска из [регламента](../verification.md).

[Проверка БД](../../server/modules/runtime/database-startup.js) · [Подключение Диска после входа](../../server/modules/runtime/yandex-disk-login.js) · [Клиентский транспорт](../../src/modules/runtime/api.js) · [Контейнер](../../deploy/docker-compose.template.yml) · [Выпуск](../../.github/workflows/deploy-yandex-cloud.yml) · [Telegram worker](../../.github/workflows/telegram-bot.yml)

Изолированный [эксперимент personal-mode](../yandex-personal-mode-experiment.md)
запускается отдельным процессом без импорта PostgreSQL и не является режимом
основного приложения или способом обхода production `verify`.

Production и personal-mode используют один OAuth-сервис `Rollapp`. Production
получает его реквизиты из существующего Yandex OAuth Lockbox, а
`YANDEX_DISK_AUTO_CONNECT=true` включает `app_folder` и очередь копирования без
отдельного Disk/Local Lockbox или второго client ID.

[MCP Commerce для Алисы](../mcp-commerce.md) регистрируется платформой отдельно на `/mcp/commerce`. `commerce-mcp.js` связывает транспорт с авторизацией, каталогом и чекаутом. Счётчик работает в изолированном фрейме. Vite проксирует запросы MCP, обнаружения и обмена кодом на тот же сервер.
