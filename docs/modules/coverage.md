# Карта покрытия модулей РОЛЛАПП

[В каталог инструкций](README.md)

## Поверхности приложения

В таблице используются внутренние имена маршрутов. Браузер показывает их канонические русские URL. Планирование, кошелёк и авторизация работают через общую платформу. Серверы сфер включают только маршруты своих приложений. [Приложения сфер](../sphere-applications.md) · [Русские URL](../../shared/modules/shell/page-urls.js)

| Точка входа | Состав |
| --- | --- |
| `/`, `/login`, `/register`, `/forgot-password`, `/reset-password` | 01 авторизация, 02 идентификация, 29 оболочка |
| `/app/wishes` | 15 вишлист, 04 категории, 05 карточки, 13 рекомендации, 28 импорт, 12 награды |
| `/:username`, `/:username/:space`, `/:username/lists/:listId`, `/:username/wishes/:wishId` | 03 профиль, 15 вишлист, 04 категории, 05 карточка и детали, 14 доступ, 17 подписки |
| `/s/:token`, `/s/:token/wishes/:wishId` | 14 доступ, 03 профиль, 15 вишлист, 05 детали |
| `/app/wishes/catalog`, `/app/wishes/catalog/item/:itemId` | 16 каталог и бренды, 05 детали, 13 предложения, 15 добавление, 12 награды |
| `/oauth/mcp/authorize` | 01 вход, подтверждение личного доступа MCP и возврат в клиент |
| `/oauth/commerce/authorize` | 01 согласие на доступ Алисы к магазину |
| `/app/store`, `/app/store?checkout=…` | 16 магазин, 05 карточка, 09 чекаут, 06 ПВЗ, 08 платежи |
| `/app/orders` | 03 вход из профиля, 10 история заказов, 09 возвраты и действия |
| `/app/rolls` | 08 кошелёк, переводы, Stars и TON, 10 операции, 12 начисления |
| `/app/friends/:section` | 17 подписки, подписчики, поиск и дни рождения, 03 публичный профиль |
| `/app/business/access` | 14 предложения клиента и ранее открытые разделы |
| `/app/spheres/:sphereId/business/:kind` | 16 каталог и магазин в сферах, 05 карточка, 09 покупка, 14 доступ |
| `/app/spheres/identity` | 22 «4 вопроса», ценности, характер, отчёты, миссия, идеальное состояние, стратегия, тезисы и принципы. 27 редактор, 28 медиа, 14 доступ |
| `/app/spheres/career` | 23 «О себе», домен, CV, перфоманс, ИПР. 24 контакты. 27 редактор, 28 медиа, 14 доступ |
| `/app/spheres/education` | 25 курсы, конференции, коучинг, списки и группы. 14 доступ |
| `/app/spheres/health` | 26 анализы, тренировки, препараты. 14 доступ |
| `/app/planning` | 18 холст/майндмэпы, задачи/пространства/связи и заметки, 19 To Do, 20 календарь, 21 Kanban |
| Настройки и профиль из шапки | 03 профиль и настроение, 02 привязки, 13 OpenRouter, 01 выход |
| Старые маршруты и запасные переходы | `/u/:username/*`, `/users/:username/*` → 03 канонический профиль. `/app/spheres/contacts` → 24 контакты в карьере. `/app/friends` → 17 подписки. `/ideas`, `/app/ideas`, `/app/gifts`, `/app/notifications`, `/app/settings` и запасные маршруты → 29 переходы и состояние отсутствующей страницы |

[Маршруты клиента](../../src/App.jsx) · [Константы путей](../../src/modules/shell/app-routing.js) · [Разделы частных сфер](../../shared/modules/access/sphere-sharing.js) · [Селектор планирования](../../src/modules/planning/planning-space-switcher.jsx)

## Дополнительные сценарии действующей платформы

Сохранённые аккаунты, приглашения и переходы между приложениями принадлежат 01. Публикации и календарь записи принадлежат 03, потребности и подарочные карты — 12, помощник и сортировка — 13, заметки — 18, трекеры сна и питания — 26. Диалоги сообщений и подключение Яндекс Диска используют общие точки входа платформы.

## HTTP API

`/**` означает базовый путь и его вложенные маршруты. При пересечении семейств используйте более конкретную строку. Владение точкой входа включает композицию. Внутри неё перечислены модули, которые отвечают за отдельные операции и данные.

| Метод и путь | Владелец точки входа и зависимости |
| --- | --- |
| `/api/auth/**`, `GET /api/me` | 01 сессия и вход, включая нативную PKCE-привязку iPhone без браузера. 02 проверка провайдера. 03 проекция аккаунта. 12 начисление при регистрации |
| `/api/me/phone/**`, `POST /api/me/telegram/link` | 02 подтверждение и привязка |
| `PATCH /api/me`, `/api/me/mood/**`, `GET /api/profile/:username` | 03 профиль. 14 доступ и 15 сводка вишлиста для публичной страницы |
| `/api/sphere-shares/**`, `/api/sphere-access-requests/**`, `/api/business-access/**`, `GET /api/shared/:token` | 14 ранее выданные права и доступ по ссылке |
| `GET /api/people`, `POST /api/profile/:username/follow` | 17 социальные связи. 03 публичная проекция. 14 использует отношение при проверке списков |
| `GET /api/dashboard`, `/api/lists/**`, `/api/wishes/**` | 15 коллекции, группы, резервы, исполнение, заметки и копирование. 14 доступ. 12 награда при создании |
| `/api/wishes/:id/marketplace-offers/**`, `GET /api/gift-suggestions`, `/api/me/openrouter/**` | 13 поиск, результаты и настройки |
| `/api/catalog/**`, `/api/vehicle-catalog/**`, `GET /api/business-marketplace/:sphere/:kind` | 16 каталог, транспорт и бизнес-выдача. 15 и 12 участвуют в добавлении желания |
| `POST /api/metadata`, `/api/uploads/images/**`, `GET /api/media/:id` | 28 импорт, хранение и выдача медиа |
| `/api/delivery/cdek/**` | 06 поиск и выбранный ПВЗ |
| `/mcp`, `/oauth/mcp/**`, `/api/mcp/**` | 30 [личный MCP](../mcp.md), 01 выдача и обновление доступа, 03 управление подключениями |
| `/mcp/commerce`, `/oauth/commerce/token`, `/oauth/commerce/revoke`, `/api/commerce/**` | 30 транспорт [MCP Commerce](../mcp-commerce.md), 01 права, 16 товары, 09 оформление, статус и отмена |
| `GET /api/rolls`, `/api/rolls/recipients/**`, `/api/rolls/transfers/**` | 08 баланс и перевод. 10 лента операций в ответе кошелька |
| `/api/rolls/stars/**`, `/api/rolls/ton/**`, `/api/ton-connect/**`, `GET /tonconnect-manifest.json`, `/api/telegram/star-invoices/**` | 08 внешние платёжные адаптеры, подтверждение и worker |
| `POST /api/telegram/webhook` | 08 обработка Stars. 30 доставка обновлений и запуск Mini App через бота |
| `POST /api/rolls/purchases`, `POST /api/business-marketplace/:sphere/purchases`, `POST /api/rolls/orders/:purchaseId/refund` | 09 команды заказа с проведением в 08 и снимком из 06 или 16 |
| `GET /api/rolls/orders` | 10 чтение истории заказов |
| `GET/POST /api/planning/canvas`, `GET/PATCH/DELETE /api/planning/canvas/:id` | 18 библиотека личных холстов, owner-scoped CRUD и сохранение по ревизии; базовый PATCH совместим с первым холстом |
| `/api/planning/**` | 18 запись и чтение общей модели для 19, 20 и 21 |
| `/api/identity/**` | 22 разделы, отчёты и их PDF с доступом из 14 |
| `/api/career/**` | 23 документы и импорт ревью с доступом из 14 |
| `/api/contacts/**` | 24 адресная книга с доступом из 14 |
| `/api/education/**` | 25 списки, курсы, конференции, коучинг и логотипы с доступом из 14 |
| `/api/health/**` | 26 тренировки, препараты, анализы и файлы с доступом из 14 |
| `GET /api/healthz` | 30 готовность API и PostgreSQL |
| `GET /ios/support`, `GET /ios/privacy` | 30 публичные документы iPhone и iPad на основном домене, общие с нативным клиентом |

Клиентский транспорт, регистрация Express, health и внешние воркеры принадлежат 30. Публичные алиасы профиля принадлежат 03, статические ресурсы и fallback SPA — 29 и 30. Рендеринг Markdown принадлежит 27 и использует сохранение доменного API.

[Регистрация Express](../../server/index.js) · [Серверные модули](../../server/modules/) · [Задачи](../../server/modules/planning/planning.js) · [Витрины](../../server/modules/catalog-marketplace/business-marketplace.js) · [Роллы](../../server/modules/payments/rolls-routes.js) · [TON](../../server/modules/payments/roll-ton.js) · [Telegram worker](../../server/modules/payments/star-invoice-worker-routes.js)
