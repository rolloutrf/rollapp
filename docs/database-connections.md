# Бюджет соединений PostgreSQL

Production и постоянные preview используют PostgreSQL 17 на ВМ Rollapp.
Сервис `postgresql@17-rollapp` хранит данные на отдельном SSD
`/srv/rollapp-postgres`. Контейнеры Compose используют примонтированный
Unix-сокет `/srv/rollapp-postgres/socket` и пароль роли из Lockbox. Для preview
PostgreSQL принимает TLS-соединения только на `127.0.0.1:5432` через штатный
SSH-туннель. В локальном env включите `ROLLAPP_DATABASE_CONNECTION=tunnel`
и задайте loopback-адрес, `sslmode=verify-full` и путь к доверенному
сертификату ВМ в `sslrootcert` для `DATABASE_URL`.

Роль `rollapp_app` ограничена двадцатью соединениями. Лимит одного
node-postgres Pool не является общим лимитом всех процессов.

Production Compose задаёт `PG_POOL_SIZE=2`; один managed development preview —
`PG_POOL_SIZE=1`. `pg.Pool` ставит параллельные запросы в очередь при достижении
локального max. Не увеличивать размер на отдельной копии без проверки суммарного
бюджета всех работающих процессов и резерва для operator READ ONLY соединения.

Применение настройки требует штатного rolling restart соответствующего сервиса.
Постоянные preview после изменения оставляются включёнными. Сохранять индивидуальные
PORT/frontend port, проверку TLS, production target и startup `verify`; не менять
общий env через symlink. Конфигурационные backups содержат секреты: хранить вне Git
с правами 0600. Отсутствующий checkout не является разрешением убить его процесс
или удалить PID-файл. Не завершать сессии PostgreSQL, не менять managed user pool,
схему и пользовательские данные ради освобождения соединений.

Переменные из `.env` имеют приоритет над `.env.local`. Чтобы задать свои
`PORT` и `APP_ORIGIN` в `.env.local`, уберите их из копии `.env` этого
checkout. Если загрузка Lockbox и проверка базы не укладываются в окно запуска,
`ROLLAPP_DEV_START_TIMEOUT_MS` увеличивает его для dev-процесса и контроллера.

Для emergency config-only rollout сохранять текущие image/APP_VERSION и остальные
поля Compose, менять только PG_POOL_SIZE через штатный metadata guard. Следующий
обычный выпуск использует то же ограничение из template. См. [случай 25 октября](wishlist-pool-recovery-2026-10-25.md).

После `launchctl bootout` старый PID может ещё завершаться. Перед повторным enable
дождаться подтверждённого выхода owned PID; сбой ps/lsof или EPERM не означает
устаревший процесс. Использовать штатный controller и сохранять PID-файл, пока
владелец не проверен. Не подменять readiness одной копии ответом другой на общем порту.
