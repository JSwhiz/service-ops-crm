# Handoff: новый Mac mini

Срез: 27 ноября 2026, Europe/Moscow. Цель — запустить локальную разработку и продолжить срочный пакет от работающей базы, сохранив чаты отдельно. Production не изменять.

## 1. Что находится в Git

- Репозиторий: https://github.com/JSwhiz/service-ops-crm.git.
- `main` / `7c61d3a`: опубликованная стабильная база; дерево совпадает с релизом `b7f919c`.
- `codex/object-create-customer-fixes-20261120`: текущая работа. `aeea9a8` — ревью ошибок; последующий handoff-коммит — документация, не реализация исправлений.
- `codex/chat-pilot-handoff-20261127`: очищенный снимок пилота из codex/product-roadmap-20261119; исходные локальные коммиты: чаты `680f23a`, контекст приёмки `5ff765e`, отложенный план `b4af3e3`. Пилот не включён в срочную ветку.
- После клонирования не ориентироваться на старый текст README о том, что dev всегда новее main. Для этого переноса брать указанную рабочую ветку и проверять SHA.

## 2. Установка инструментов

На Apple Silicon использовать arm64-версии инструментов. Не копировать node_modules, dist, .next и контейнеры приложения со старой архитектуры. Docker-образы должны подходить текущей машине.

Нужны Xcode Command Line Tools, Git, Node.js 22.x (как CI), pnpm 10.33.0 и Docker Desktop с Compose v2. Docker Desktop открыть вручную и дождаться готовности. На старом Mac обнаружен Node 26.13.1: это описание старой машины, а не рекомендация заменить Node 22 в CI.

Если используется Homebrew:

```sh
xcode-select --install
brew install git node@22
export PATH="$(brew --prefix node@22)/bin:$PATH"
npm install --global pnpm@10.33.0
node --version
pnpm --version
docker version
docker compose version
```

Добавить PATH Node 22 в пользовательский shell profile. На Apple Silicon Homebrew обычно находится в /opt/homebrew; не жёстко переносить этот путь на Intel. Установку Homebrew/Docker выполнять из официальных источников; скрипты скачивания в этот handoff не включены.

## 3. Клонирование

Ниже сценарий после разрешённой публикации двух веток. На момент подготовки handoff публикация заблокирована до отдельного подтверждения пользователя; актуальное состояние см. README этого каталога. Если публикации ещё нет, использовать закрытый bundle: git clone /путь/repository-private.bundle service-ops-crm, затем git switch codex/object-create-customer-fixes-20261120. Для дальнейшей обычной работы переименовать bundle-origin (git remote rename origin transfer) и добавить настоящий origin из раздела1; fetch после этого не публикует локальные ветки.

```sh
mkdir -p "$HOME/Documents/Codex"
cd "$HOME/Documents/Codex"
git clone https://github.com/JSwhiz/service-ops-crm.git
cd service-ops-crm
git fetch origin --prune
git switch --track origin/codex/object-create-customer-fixes-20261120
git status --short
git log -3 --oneline
pnpm install --frozen-lockfile
```

Если локальная ветка уже существует — git switch с её именем без --track. Открыть эту папку как проект Codex. Не привязывать новый чат к старому Desktop-пути. Прочитать AGENTS.md и два остальных handoff.

## 4. Настройки локального окружения

Прежде чем запускать bootstrap, подготовить только локальные env:

```sh
cp .env.infra.example .env.infra.local
cp .env.backend.example .env.backend.local
cp .env.frontend.example .env.frontend.local
chmod 600 .env.infra.local .env.backend.local .env.frontend.local
```

Команды cp предназначены для нового клона без существующих env; не перезаписывать уже настроенные файлы. Примеры содержат тестовые значения. Заменить FIRST_ADMIN_PASSWORD и JWT secrets своими локальными значениями до bootstrap. Не использовать production-пароли/ключи. Значения не вставлять в переписку, Git или скриншоты. NEXT_PUBLIC_* публичны, секреты в них недопустимы.

| Область | Основные параметры / связь |
| --- | --- |
| Часовой пояс | APP_TIMEZONE=Europe/Moscow |
| Frontend | localhost:3000; NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1 |
| Backend | BACKEND_PORT=4000; APP_BASE_URL=http://localhost:3000 |
| PostgreSQL | 127.0.0.1:55432; DATABASE_URL согласовать с POSTGRES_DB/USER/PASSWORD |
| Redis | localhost:6379; REDIS_URL |
| Файлы | MinIO API localhost:9000, console localhost:9001; bucket и MINIO_* должны совпадать с infra |
| Cookies | localhost: AUTH_COOKIE_SECURE=false, SAME_SITE=lax, DOMAIN пустой |
| Первый вход | FIRST_ADMIN_LOGIN/PASSWORD/FULL_NAME из локального backend env |
| Push | Для обычной разработки явно WEB_PUSH_ENABLED=false; рабочие VAPID ключи не переносить |
| Office preview | FILE_PREVIEW_OFFICE_EXECUTABLE, TEMP_DIR, TIMEOUT и MAX_ATTEMPTS — см. example |

По умолчанию используем host-приложения + инфраструктуру Docker. Не запускать одновременно приложения на хосте и через Docker на тех же портах. При занятом порте сначала установить владельца, не останавливать чужие проекты. CVAT ранее занимал большую часть памяти; при необходимости останавливать только его контейнеры, без удаления данных и без общего docker stop.

## 5. Первый запуск на НОВОЙ пустой локальной базе

```sh
pnpm bootstrap:local
```

Скрипт создаёт недостающие env из примеров, поднимает PostgreSQL/Redis/MinIO, генерирует Prisma Client, применяет миграции, запускает seed и bootstrap учредителя. Поэтому env нужно настроить ДО него.

Важно: seed и bootstrap:first-admin изменяют пользователей; bootstrap сбрасывает пароль существующего login. Не запускать их автоматически на перенесённой базе. Инструкции ниже для неё другие.

В двух отдельных терминалах из корня проекта:

```sh
pnpm --filter backend start:dev
```

```sh
pnpm --filter frontend dev
```

Проверка:

```sh
curl --fail http://localhost:4000/api/v1/health
curl --fail --output /dev/null http://localhost:3000/login
pnpm infra:ps
```

Войти через /login с локальным bootstrap пользователем. Открыть объекты, форму нового объекта, табель, чаты, файл. Наличие старых клиентских данных не ожидается на пустой базе. Ошибки из ревью пока не исправлены: успешный запуск не равен их закрытию.

## 6. Если нужны текущие ЛОКАЛЬНЫЕ данные

Git не содержит базу и MinIO. Для сохранения тестовых записей нужны согласованные дамп PostgreSQL и копия bucket/локального volume MinIO, а также соответствующие локальные env. Перед экспортом остановить записи локального приложения. Восстанавливать только в новую изолированную локальную БД и хранилище, проверять ссылки на файлы. Не копировать production базу на Mac: ранее пользователь разрешил хранить production backups только на сервере.

В этом задании дамп БД, MinIO и реальные env не экспортировались. Если они нужны, сделать отдельный защищённый перенос со старого Mac; до него старый Mac/volumes не очищать. Перенос env согласовать с паролями именно восстановленной локальной БД. Для пустой базы предпочтительнее новые локальные секреты.

После восстановления: pnpm db:generate, затем pnpm --filter backend prisma:deploy против проверенного localhost DATABASE_URL. Seed/bootstrap не выполнять. Проверить вход, counts и реальные байты вложения. Резервную копию не удалять после одной проверки health.

## 7. Docker-вариант приложения и предпросмотр Office

Для работы backend/frontend внутри Docker вместо host-режима: прочитать scripts/bootstrap-docker.mjs, подготовить .env.backend.docker.local и .env.frontend.docker.local из примеров и выполнить pnpm bootstrap:docker только для новой базы. Этот путь ставит LibreOffice в backend dev-image. Не смешивать hostname localhost и сервисные имена postgres/redis/minio внутри контейнера.

Host-режиму для конвертации DOCX/XLSX нужен LibreOffice и доступный исполняемый файл; на macOS путь к установленному приложению задаётся FILE_PREVIEW_OFFICE_EXECUTABLE. Без него запуск CRM возможен, но это не проверка Office-preview. Не копировать .next: production build и dev не должны писать в одну .next одновременно. Изолированная проверка использует существующий CRM_PREVIEW_DIST_DIR=.next-acl-preview-<число> либо отдельную рабочую копию.

## 8. Приёмка прав и внешние файлы

Матрица хранится в Git. Её оригиналы доказательств частично лежат вне репозитория: 129 файлов, суммарно 533 351 110 байт. На старом Mac 27 ноября их хэши подтверждены штатным валидатором. Клонирование Git их НЕ переносит.

Без оригиналов можно проверить только переносимые receipts:

```sh
ACCESS_EVIDENCE_MODE=receipts pnpm test:access-matrix
```

Это не повтор сценариев и не подтверждение наличия оригиналов. По умолчанию raw-режим требует оригиналы по историческим абсолютным путям и одну repository alias. На новом username эти пути отличаются. Не исправлять каноническую матрицу и её hash простой заменой HOME. Перенести файлы закрыто и отдельно подготовить проверяемую карту старый→новый путь; до такой адаптации пользоваться receipts и явно указывать ограничение.

Закрытый архив handoff включает оригиналы receipt-файлов и карту их относительных имён; он не заменяет все снимки/видео старого Codex workspace. Нужные дополнительные outputs переносить отдельно через защищённый диск/AirDrop. Не публиковать их в Git.

## 9. Git-архив и старые stash

Закрытый bundle содержит Git refs и два stash старого Mac. Он нужен для страховки, но не для обычного клонирования GitHub. Сначала проверить его: git bundle verify /путь/repository-private.bundle. Посмотреть refs: git bundle list-heads /путь/repository-private.bundle. Для отдельного восстановления клонировать bundle в ДРУГУЮ папку; не применять старые stash на текущую ветку автоматически. Stash 0 содержит старый большой патч объектов/графиков, stash 1 — старые материалы презентации. Они не объявлены актуальными исправлениями.

Секреты env и SSH не включены в bundle как отдельные runtime файлы; исторические Git/stash могут содержать внутренние данные, поэтому весь архив считать закрытым. На GitHub публикуются текущая срочная ветка и очищенная ветка пилота codex/chat-pilot-handoff-20261127, без --all и без refs/stash.

## 10. Codex, SSH и настройки машины

Репозиторные навыки в .agents/skills приедут с Git. Персональные навыки ~/.agents/skills, ~/.codex/skills, плагины, настройки моделей, история чатов, браузерные сессии и MCP-подключения Git не переносит. Установить Codex, авторизоваться и заново подключить нужные сервисы. Логины/токены/браузерные cookies не включать в handoff. Перенос личных skill-файлов возможен отдельно, пути адаптировать.

Для будущего разрешённого SSH-доступа alias srm был shell alias в ~/.zshrc, а не Host srm в ~/.ssh/config. Создать новый SSH-ключ на новом Mac предпочтительнее копирования private key; регистрацию ключа согласовать отдельно. Настоящий host и identity настроить через защищённый канал. Для текущей локальной задачи SSH вообще не требуется.

Рекомендованный путь проекта — Documents/Codex/service-ops-crm, чтобы Codex мог редактировать его в выбранном workspace. Старый путь Desktop/service-ops-crm требовал отдельных разрешений на запись.

## Готовность переноса

- [ ] Две рабочие ветки доступны на GitHub, нужная ветка открыта.
- [ ] Node 22 / pnpm 10.33.0 / Docker Compose доступны.
- [ ] Local env настроены, секреты не в Git, URL не production.
- [ ] Новая БД запущена bootstrap ИЛИ перенесённая восстановлена без seed.
- [ ] Вход, объекты, табель и файлы реально открываются.
- [ ] Ограничения receipts/raw и непринятые критерии сохранены.
- [ ] Старые stash и закрытый архив доступны на новом Mac до очистки старого.
