# Service Ops CRM на новом Mac mini

Актуально на 1 декабря 2026 года. Для обычной локальной разработки достаточно клона GitHub и новой тестовой базы. Если нужны записи и вложения со старого Mac, используйте отдельный сценарий переноса данных.

## 1. Какую ветку стянуть

| Цель | Ветка в `origin` |
| --- | --- |
| Продолжить работу над созданием объекта, графиком 2/2 и присутствием | `feature/object-attendance-source-20261130` |
| Открыть отдельный пилот интерфейса чатов | `codex/chat-pilot-handoff-20261127` |
| Посмотреть базовую версию без текущего пакета объектов | `main` |

Основную рабочую ветку берите целиком. На прикладном коммите `cedb137` прошёл [полный GitHub CI](https://github.com/JSwhiz/service-ops-crm/actions/runs/46383092966). Последующие коммиты с handoff уточняют эту инструкцию. Для отдельной работы с чатами используйте другой checkout и запускайте один экземпляр CRM за раз: стандартные порты и имена контейнеров общие.

## 2. Установить инструменты

Нужны Xcode Command Line Tools, Git, Node.js **22.x**, pnpm **10.33.0** и Docker Desktop с Compose v2. На Apple Silicon используйте arm64. Откройте Docker Desktop и дождитесь запуска движка.

С уже установленным Homebrew:

```sh
xcode-select --install
brew install git node@22
export PATH="$(brew --prefix node@22)/bin:$PATH"
npm install --global pnpm@10.33.0

git --version
node --version
pnpm --version
docker version
docker compose version
docker context show
```

Добавьте строку `export PATH=…` в профиль оболочки, чтобы оба терминала использовали Node 22. Проверьте, что Docker CLI подключён к Docker Desktop этого Mac.

## 3. Клонировать репозиторий

```sh
mkdir -p "$HOME/Documents/Codex"
cd "$HOME/Documents/Codex"
git clone --branch feature/object-attendance-source-20261130 \
  https://github.com/JSwhiz/service-ops-crm.git
cd service-ops-crm

git status --short --branch
git log -3 --oneline
git merge-base --is-ancestor cedb137 HEAD
pnpm install --frozen-lockfile
```

В Codex откройте папку `Documents/Codex/service-ops-crm` как рабочее пространство. Для первого чата прочтите [актуальный контекст](README.md) и `AGENTS.md`. Папки `node_modules`, `dist` и `.next` собираются на новом Mac из исходников.

## 4. Подготовить локальные настройки

Из корня клона. Условия в цикле сохраняют существующие файлы.

```sh
umask 077
for part in infra backend frontend; do
  [ -e ".env.$part.local" ] || cp ".env.$part.example" ".env.$part.local"
done
chmod 600 .env.infra.local .env.backend.local .env.frontend.local
```

Откройте файлы в редакторе и проверьте связи. Для новой базы выберите свой локальный пароль первого входа и два разных JWT-секрета. Команда `openssl rand -hex 32` создаёт один секрет за запуск. Пароли и ключи храните в локальных `.env.*.local`.

| Файл | Что проверить |
| --- | --- |
| `.env.infra.local` | PostgreSQL на `55432`, Redis на `6379`, MinIO API на `9000`, консоль на `9001`. Для новой базы можно взять тестовые настройки из примера. |
| `.env.backend.local` | `BACKEND_PORT=4000`, `APP_BASE_URL=http://localhost:3000`, `APP_TIMEZONE=Europe/Moscow`. `DATABASE_URL` указывает на `127.0.0.1:55432` и совпадает с параметрами PostgreSQL. `REDIS_URL`, `MINIO_ENDPOINT`, порт, ключи и bucket совпадают с Docker-настройками. |
| `.env.backend.local`, вход | `FIRST_ADMIN_LOGIN`, `FIRST_ADMIN_PASSWORD`, `FIRST_ADMIN_FULL_NAME`. Для HTTP на `localhost` оставьте `AUTH_COOKIE_DOMAIN` пустым, `AUTH_COOKIE_SECURE=false`, `AUTH_COOKIE_SAME_SITE=lax`. Для обычной локальной разработки можно явно задать `WEB_PUSH_ENABLED=false`. |
| `.env.frontend.local` | `NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1`. Значения `NEXT_PUBLIC_*` доступны в браузере. |

При локальной разработке приложение и API запускаются на Mac, а PostgreSQL, Redis и MinIO работают в Docker. Используйте `localhost` и для адресной строки браузера, и в `APP_BASE_URL`: смешение `127.0.0.1` и `localhost` может нарушить вход.

## 5. Первый запуск с пустой базой

Сначала проверьте, что на новом Mac ещё нет базы CRM с нужными данными. Для чистого локального набора выполните:

```sh
pnpm bootstrap:local
pnpm infra:ps
```

Скрипт запускает инфраструктуру, генерирует Prisma Client, применяет миграции, загружает тестовые данные и создаёт учётную запись из `FIRST_ADMIN_*`. Инициализация первого пользователя может сбросить пароль существующего логина. Для базы с сохранёнными данными переходите к разделу 8.

В двух отдельных терминалах из корня проекта:

```sh
pnpm --filter backend start:dev
```

```sh
pnpm --filter frontend dev
```

Дождитесь готовности обоих процессов и проверьте:

```sh
curl -fsS http://localhost:4000/api/v1/health
curl -fsS -o /dev/null -w 'CRM HTTP %{http_code}\n' http://localhost:3000/login
pnpm infra:ps
```

Откройте [локальную CRM](http://localhost:3000/login) и войдите пользователем из `FIRST_ADMIN_*`. У `minio-init` штатное состояние после создания bucket — `exited (0)`.

На пустой базе начните с `Объекты → Создать объект`. Для проверки графика заведите учебных сотрудников в разделе «Сотрудники». В форме объекта выберите `Команда и графики → Добавить позицию → 2/2 — две группы, ежедневное покрытие`, назначьте по одному сотруднику в группу и проверьте чередование А–А–Б–Б в предпросмотре. После создания подтвердите учебный выход в `Сегодня → Смены сегодня` и сравните табель с выгрузкой Excel. Для проверки хранилища прикрепите и откройте учебный файл.

## 6. Обычный запуск и обновление

После перезагрузки Mac откройте Docker Desktop, выполните `pnpm infra:up` и запустите API и фронтенд в двух терминалах, как в разделе 5. Остановить приложения можно через Ctrl+C в соответствующих терминалах. `pnpm infra:down` останавливает инфраструктуру CRM и сохраняет volumes.

Для обновления чистого checkout остановите приложения, затем выполните:

```sh
git status --short --branch
git pull --ff-only
pnpm install --frozen-lockfile
pnpm infra:up
pnpm db:generate
pnpm --filter backend prisma:deploy
```

Запустите приложения снова. `prisma:deploy` применяет уже записанные в репозитории миграции к базе из локальной конфигурации. Первичную загрузку пользователей выполняйте только в сценарии пустой базы. `infra:reset` и `dev:docker:reset` удаляют volumes CRM вместе с базой и файлами.

## 7. Что проверить, если CRM висит на «Загрузка»

| Симптом | Действие |
| --- | --- |
| Страница открывается, API на `4000` недоступен | Проверьте терминал API и `pnpm infra:ps`. Фронтенд может вернуть HTTP 200 и при остановленном API. |
| Docker недоступен | Откройте Docker Desktop, дождитесь готовности и проверьте `docker version`. |
| Ошибка соединения с базой или Redis | Проверьте здоровье контейнеров через `pnpm infra:ps`, затем порты и адреса в backend env. Подробности — `pnpm infra:logs`. |
| Вход зацикливается | Проверьте URL API, `APP_BASE_URL` и настройки cookies из раздела 4. После изменения env перезапустите оба приложения. |
| Занят один из портов | Определите процесс через `lsof -nP -iTCP -sTCP:LISTEN` и проверьте контейнеры. Если CRM запускается на других портах, согласованно поменяйте настройки сервисов и ссылки между ними. |
| Ошибка скачивания или загрузки файла | Проверьте MinIO, имя bucket, значения `MINIO_*` и код завершения `minio-init`. Для DOCX/XLSX отдельно нужен LibreOffice. |

На текущем Apple Silicon образы PostgreSQL, Redis и MinIO из примера работали как `linux/arm64`. Если загрузка именно закреплённого образа MinIO или MC завершится ошибкой, в [.github/workflows/ci.yml](../../.github/workflows/ci.yml) есть команды сборки обеих закреплённых версий из исходников. При таком варианте укажите получившиеся теги `service-ops-ci/minio:…` и `service-ops-ci/mc:…` в `.env.infra.local`, затем повторите запуск.

Для предпросмотра Office в режиме запуска на Mac установите LibreOffice. Пример настройки для стандартного пути установки:

```dotenv
FILE_PREVIEW_OFFICE_EXECUTABLE=/Applications/LibreOffice.app/Contents/MacOS/soffice
```

Перезапустите API и откройте учебный DOCX или XLSX. Режим запуска всего приложения в Docker описан в [README](../../README.md#полностью-docker-based-режим). Он использует `.env.backend.docker.local` и `.env.frontend.docker.local` с адресами сервисов внутри Docker. Используйте один режим запуска приложения одновременно.

## 8. Перенести старые локальные записи и вложения

Git переносит код. Для записей нужны **согласованная пара** — дамп локального PostgreSQL и архив локального хранилища MinIO. Ниже сценарий для стандартной конфигурации Docker Compose из репозитория, где MinIO использует именованный volume в `/data`. Выполняйте его только для тестового окружения на Mac. Серверные резервные копии остаются на сервере.

### На старом Mac

Остановите API и фронтенд и убедитесь, что другие процессы CRM в эту базу не пишут. Оставьте PostgreSQL работающим. Выполните из корня проекта:

```sh
(
set -e
umask 077
transfer_dir=$(mktemp -d "$HOME/crm-local-transfer.XXXXXX")
compose_crm() { docker compose --env-file .env.infra.local -f docker-compose.dev.yml "$@"; }

compose_crm exec -T postgres sh -ec '
  PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -h 127.0.0.1     -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner --no-acl
' > "$transfer_dir/postgres.dump"
test -s "$transfer_dir/postgres.dump"

crm_minio_volume=$(docker inspect service_ops_minio --format '{{range .Mounts}}{{if and (eq .Destination "/data") (eq .Type "volume")}}{{.Name}}{{end}}{{end}}')
test -n "$crm_minio_volume"
compose_crm stop minio
trap 'compose_crm start minio' EXIT
docker run --rm \
  --mount "type=volume,source=$crm_minio_volume,target=/data,readonly" \
  --mount "type=bind,source=$transfer_dir,target=/backup" \
  alpine:3.22 tar -C /data -czf /backup/minio.tar.gz .
test -s "$transfer_dir/minio.tar.gz"

chmod 600 "$transfer_dir/postgres.dump" "$transfer_dir/minio.tar.gz"
git rev-parse HEAD > "$transfer_dir/source-commit.txt"
(cd "$transfer_dir" && shasum -a 256 postgres.dump minio.tar.gz source-commit.txt > SHA256SUMS)
printf 'Папка локального переноса: %s\n' "$transfer_dir"
compose_crm start minio
trap - EXIT
)
```

Скопируйте папку через защищённый личный носитель или другой закрытый канал. Укажите на новом Mac прежнее имя bucket и параметры доступа к этому локальному MinIO. Проверьте согласованность параметров infra и backend. Учётные записи и хеши паролей находятся в дампе базы, поэтому после восстановления вход выполняется существующей локальной учётной записью. Redis для этой процедуры поднимается заново, на новом Mac потребуется повторный вход.

### На новом Mac

Подготовьте код и env по разделам 2–4. Восстанавливайте в пустую локальную БД и пустой volume. Используйте ту же закреплённую версию MinIO, что на старом Mac. Если на новом Mac уже запускалась инициализация и появились данные, остановитесь до восстановления и выберите отдельное окружение, чтобы сохранить их.

В терминале из корня проекта задайте фактический путь к перенесённой папке:

```sh
(
set -e
transfer_dir="$HOME/путь-к-папке-crm-local-transfer"
(cd "$transfer_dir" && shasum -a 256 -c SHA256SUMS)
compose_crm() { docker compose --env-file .env.infra.local -f docker-compose.dev.yml "$@"; }

compose_crm up -d --wait postgres redis
compose_crm create minio
crm_minio_volume=$(docker inspect service_ops_minio --format '{{range .Mounts}}{{if and (eq .Destination "/data") (eq .Type "volume")}}{{.Name}}{{end}}{{end}}')
test -n "$crm_minio_volume"
test "$(docker inspect service_ops_minio --format '{{.State.Running}}')" = false
tables=$(compose_crm exec -T postgres sh -ec '
  PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 \
    -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1
' <<'SQL'
select count(*) from pg_tables
where schemaname not in ('pg_catalog', 'information_schema');
SQL
)
if [ "$tables" != 0 ]; then
  printf '%s\n' 'Целевая база уже содержит таблицы' >&2
  exit 1
fi

docker run --rm \
  --mount "type=volume,source=$crm_minio_volume,target=/data" \
  --mount "type=bind,source=$transfer_dir,target=/backup,readonly" \
  alpine:3.22 sh -ec '
    if [ -n "$(ls -A /data)" ]; then
      printf "%s\n" "Volume MinIO уже содержит данные" >&2
      exit 1
    fi
    tar -C /data -xzf /backup/minio.tar.gz
  '

compose_crm exec -T postgres sh -ec '
  PGPASSWORD="$POSTGRES_PASSWORD" pg_restore -h 127.0.0.1 \
    -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    --no-owner --no-privileges --exit-on-error --single-transaction
' < "$transfer_dir/postgres.dump"

pnpm infra:up
pnpm db:generate
pnpm --filter backend prisma:deploy
)
```

Запустите API и фронтенд по разделу 5. Проверьте вход, знакомый тестовый объект и открытие ранее загруженного вложения. PostgreSQL восстанавливается одной транзакцией. Если перенос прервался после распаковки MinIO, проверьте состояние обоих хранилищ перед новой попыткой. Сохраните исходные файлы и старые volumes до проверки записей и вложений.

## 9. Git, Codex и материалы вне репозитория

- **Если GitHub недоступен,** старый закрытый bundle можно проверить командой `git bundle verify` и открыть в отдельной папке. Посмотрите, какие ветки он содержит, через `git bundle list-heads`. Bundle от 27 ноября предшествует пакету 2/2. Для актуального кода берите GitHub-ветку или новый закрытый снимок ветки. Старые stash остаются отдельно.
- **Для приёмки прав** репозиторий содержит матрицу и подтверждения происхождения результатов. Быстрая проверка переносимой части — `ACCESS_EVIDENCE_MODE=receipts pnpm test:access-matrix`. Исходные скриншоты, видео и трассы из старого рабочего пространства Codex нужно переносить закрыто. Для их проверки на новом Mac требуется карта путей. Подробности в [контексте нового чата](NEW_CHAT_CONTEXT_2026-11-27.md).
- **Для Codex** репозиторные инструкции и навыки приедут с Git. Персональные плагины, сессии, подключения и история чатов настраиваются отдельно. Для локального запуска достаточно GitHub и Docker Desktop. SSH и серверный alias в этом сценарии не нужны.
- **Для проверки кода** используйте `ACCESS_EVIDENCE_MODE=receipts pnpm ci:check`. Сборку фронтенда запускайте после остановки dev-процесса либо с отдельным `CRM_PREVIEW_DIST_DIR`, чтобы два процесса не использовали одну директорию `.next`.

## 10. Чек-лист готовности

- [ ] Выбрана нужная ветка `origin`, зависимости установлены по lockfile.
- [ ] Docker Desktop работает, три локальных сервиса инфраструктуры здоровы.
- [ ] Использован один сценарий: пустая база или восстановление существующей.
- [ ] API отвечает на `4000`, CRM открывается на `3000` и принимает вход.
- [ ] Открываются объекты, форма создания и табель. Учебный или восстановленный файл читается.
- [ ] При переносе подтверждены хэши архива и сохранены исходные копии.
