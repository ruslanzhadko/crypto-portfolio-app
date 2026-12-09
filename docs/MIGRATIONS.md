# Переносы, настройка и экономия — инструкции

Создано 20 октября 2026 года, обновлено 06.12. Здесь собраны пошаговые инструкции для всех запланированных
переносов и настроек: что делать, в каком порядке, как проверить и как откатить. Почему
выбрана именно такая схема (причины расхода, архитектура, цены) — в
[INFRASTRUCTURE.md](INFRASTRUCTURE.md). Выпуск бирж в production подробно — в
[EXCHANGES_HANDOFF.md](EXCHANGES_HANDOFF.md) §8.

Общие правила для любого переноса:

- Сначала резервная копия и проверка способа восстановления, потом изменения.
- Секреты не печатать в чат, логи и Git; переносить через защищённые файлы/панели.
- Переносить код и схему, а не подменять рабочую БД тестовой.
- Каждое изменение проверять по факту (свежая синхронизация, ответ БД, график Neon), а не
  только по зелёному CI.

## 1. Текущая инфраструктура и стоимость (06.12.2026)

| Компонент | Где | Стоимость | Цель |
| --- | --- | --- | --- |
| Сайт + API | GCP VM, контейнер `cryptoportfolio-web` за Caddy `cryptoportfolio-proxy`, https://cryptoportfolio.duckdns.org (§5c). Vercel на паузе с 03.12, не используется | $0 | Платный VPS (§6), свой домен |
| БД | Neon, проект `cryptoportfolio` (`aws-eu-central-1`), ветка `production` (0,25 CU) | Free или Launch — по §3 | $0–8/мес |
| Exchange worker | GCP VM `cryptoportfolio-worker`, `europe-central2-a`, контейнер `cryptoportfolio-worker-production` | Пробный период GCP (~до января 2027) | Платный VPS |
| Telegram listener | Та же VM, `cryptoportfolio-listener-production` | $0 | — |
| Триггеры и `update-prices` | Та же VM, `cryptoportfolio-triggers-production` (§5) | $0, будит БД раз в 30 мин | — |
| Сигнал «пользователь смотрит» | Память процесса сайта, `/api/worker/activity` внутри VM (`http://web:3000`) | $0 | — |
| Резервные копии | Ручные, на компьютере владельца (путь — в `docs/private/`) | $0 | Ежедневно с VM в R2/B2 (§8) |

Бюджет: ориентир $10–15/мес, потолок ~$20. Ожидаемо после всех шагов: VPS ~$5–12 +
резервный VPS ~€4–5 (по желанию) + Neon $0–8 + домен ~$1/мес.

## 2. Где лежат секреты и настройки (только имена)

| Место | Что там | Кто читает |
| --- | --- | --- |
| VM: `~/.config/cryptoportfolio/web.env` (600) | Все переменные сайта (список — INFRASTRUCTURE.md §6a), `AUTH_URL`, `AUTH_TRUST_HOST=true` | `cryptoportfolio-web` |
| VM: `~/.config/cryptoportfolio/exchange-production.env` (600) | Production БД, `EXCHANGES_ENABLED`, пилот, keyring шифрования, fingerprint, IP, `EXCHANGE_WORKER_SIGNAL_SECRET`, `EXCHANGE_ACTIVITY_URL`, `NEXT_PUBLIC_APP_URL` (ссылки в сообщениях), CoinGecko, `TELEGRAM_BOT_TOKEN`, `DEMO_USER_ID` | `cryptoportfolio-worker-production` |
| VM: `~/.config/cryptoportfolio/telegram-feed.env` (600) | `DATABASE_URL`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_USER_SESSION`, `EXCHANGE_ACTIVITY_URL`, `EXCHANGE_WORKER_SIGNAL_SECRET` | `cryptoportfolio-listener-production` |
| VM: `~/.config/cryptoportfolio/price-triggers.env` (600) | `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, CoinGecko, `EXCHANGE_ACTIVITY_URL`, `EXCHANGE_WORKER_SIGNAL_SECRET`, `NEXT_PUBLIC_APP_URL`, `CRON_SECRET`, `DEMO_USER_ID`, `UPDATE_PRICES_LOCAL=1` с ключами кошельков | `cryptoportfolio-triggers-production` |
| VM: `/etc/cryptoportfolio-worker-deploy.conf` (root, 600) | `branch=main`, state `/var/lib/cryptoportfolio-worker-production-deploy`, env-файл, имя контейнера | Root-скрипт деплоя |
| GitHub → Environment `worker-preview` | SSH-ключ деплоя, known_hosts, `WORKER_HOST`, `WORKER_USER` | GitHub Actions |
| GitHub → переменная репозитория `WEB_APP_URL` | Публичный адрес сайта, вшивается в образ | Job `web-image` |
| BotFather → бот → Login Widget | Client Secret (`AUTH_TELEGRAM_SECRET`), Trusted Origin и redirect сайта | Вход через Telegram |
| DuckDNS (вход через GitHub) | A-запись `cryptoportfolio` → IP VM | DNS |

Значения в env-файлах — без кавычек (Docker `--env-file` их не снимает). Env читается только при создании
контейнера: после правки — пересоздать (§5). Keyring шифрования (`EXCHANGE_ENCRYPTION_KEYS`) у сайта и worker
одинаковый и никогда не хранится в БД; старые версии ключа не удалять, пока ими что-то зашифровано. Секрет
сигнала одинаковый в `web.env` и env worker; ротация — новый в обоих файлах и пересоздать контейнеры.
Новый пилотный пользователь или `DEMO_USER_ID` — во все env, где переменная есть.

## 3. Neon: Free или Launch

Решение — по замерам: Neon → проект → **Monitoring** за 3–7 дней. Ориентир для Free: ≤ 2–2,5 CU·ч/сутки
на весь проект (лимит 100 CU·ч/месяц) и egress заметно меньше 5 ГБ/месяц; тогда Billing → Change plan → Free
(≤ 10 веток и ≤ 1 ГБ хранения на проект). Иначе — Launch с 0,25 CU и уведомлением о тратах ($3–8/мес).
Тариф действует на всю организацию; перенос проекта Launch → Free-организация Neon не разрешает.

## 4. Миграции схемы production

Только добавление, никаких `DROP`/`ALTER` существующих таблиц и `prisma migrate reset`:

1. Резервная копия: `pg_dump --format=custom` в контейнере `postgres:16-alpine` по `DIRECT_URL`, проверка
   восстановлением во временный PostgreSQL и сверкой числа строк.
2. `npx prisma migrate diff --from-url <DIRECT_URL> --to-schema-datamodel prisma/schema.prisma --script` — ровно
   SQL из файла `prisma/<имя>.sql`.
3. `BEGIN; <файл> COMMIT;` через `prisma db execute --url <DIRECT_URL>` (кроме `ALTER TYPE … ADD VALUE` — сам
   по себе), повторный diff с `--exit-code` = 0.
4. Пуш в `main` — **после** миграции: сайт и worker читают новые колонки сразу.

Применены (файлы в `prisma/`): `exchange-transfers.sql` 22.10, `holding-series.sql` 23.10, `transfers-from.sql`
25.10, `position-alerts.sql` 27.10, `ton-network.sql` и `closed-trades.sql` 29.10, `closed-trade-excluded.sql`
30.10, `balance-report-days.sql` 09.12. В production есть резервная таблица `PortfolioCapitalSnapshot_backup_…` (23.10) — не трогать.

**Демо-аккаунт** (`/demo`): данные создаёт `scripts/demo-seed.ts --yes` (только записи
`demo@cryptoportfolio.demo`), печатает `DEMO_USER_ID` — его нужно добавить в `web.env`, `exchange-production.env`
и `price-triggers.env` сразу, иначе `update-prices` синхронизирует демо-адреса с блокчейном и сотрёт балансы.
TON: без `TONAPI_KEY` ~1 запрос/с; ключ при нехватке — в `web.env` и `price-triggers.env`.

## 5. Контейнеры на VM: деплой, логи, восстановление

Все контейнеры поднимает root-скрипт `deploy/worker-update.sh` (установлен как
`/usr/local/sbin/cryptoportfolio-worker-update`) из `main`: GitHub Actions по SSH и таймер раз в 2 минуты.
Образ воркеров (`Dockerfile.exchanges`) собирается на VM только при изменении их кода; сайт тянется из GHCR.
Контейнер, чьего env-файла нет, пропускается; ошибка listener/триггеров/сайта не откатывает worker.
После изменения скрипта в репозитории его нужно переустановить вручную:

```bash
sudo bash -c 'source /etc/cryptoportfolio-worker-deploy.conf; git --git-dir="$state/repo.git" show <SHA>:deploy/worker-update.sh > /tmp/w.new && bash -n /tmp/w.new && install -m 0755 /tmp/w.new /usr/local/sbin/cryptoportfolio-worker-update && rm /tmp/w.new'
```

- Пересоздать один контейнер (после правки env): `sudo docker rm -f <имя> && sudo /usr/local/sbin/cryptoportfolio-worker-update`.
  Worker так не пересоздаётся — для него полный передеплой:
  `sudo bash -c 'source /etc/cryptoportfolio-worker-deploy.conf; rm -f "$state/deployed"' && sudo /usr/local/sbin/cryptoportfolio-worker-update`.
- Логи: `sudo docker logs --tail 50 <имя>`; перед пересозданием скрипт сохраняет их в
  `/var/log/cryptoportfolio/<контейнер>-<UTC>.log` (20 последних на контейнер). `docker rm -f` вручную — без копии.
- Упавший коммит: метки `<state>/failed` (worker) и `<state>/web-failed` (сайт) — удалить перед повтором.
- Диск 19 ГБ: скрипт оставляет текущий и предыдущий образ и чистит кэш сборки старше суток. Если всё же
  `ENOSPC`: `sudo docker image prune -a -f && sudo docker builder prune -a -f`, удалить `<state>/failed`, повторить.

**Listener: одновременно только один процесс с сессией Telegram.** Второй экземпляр даёт
`AuthKeyDuplicatedError`, и Telegram аннулирует сессию. Лечение: остановить все копии, на ПК
`npm run telegram:feed:auth -- --qr`, новую сессию — в `TELEGRAM_USER_SESSION`, пересоздать контейнер.
Строка «caught up @канал» в логе — пост подобран опросом каналов.

**Триггеры** (`scripts/price-trigger-worker.ts`): правила в памяти, читаются в окна :00/:30 и в течение минуты
после правки на сайте; цены каждые 20 с с Binance, иначе Gate (сверка с CoinGecko ±3%), остальные — CoinGecko раз
в 10 минут; в БД — только срабатывания и раз в окно последняя цена. В каждом окне :00/:30 тот же контейнер
обновляет цены и балансы кошельков: с `UPDATE_PRICES_LOCAL=1` сам (лог `... here (UPDATE_PRICES_LOCAL)`), иначе
вызовом `/api/cron/update-prices` сайта с `CRON_SECRET`. Проверка: `[triggers] wallet prices: wallets N, ...`.

## 5c. Сайт на VM — выполнен 06.12.2026

Причина: 03.12 Vercel Hobby поставил проект на паузу (Active CPU 7 ч из 4, вызовы 1M из 1M).
Адрес — **https://cryptoportfolio.duckdns.org** (DuckDNS, A-запись на IP VM; свой домен — позже).

Как устроено: GitHub Actions (job `web-image`, нужна переменная репозитория `WEB_APP_URL`) собирает
`Dockerfile.web` (Next standalone) в публичный `ghcr.io/ruslanzhadko/crypto-portfolio-app-web:<sha>`; скрипт
деплоя тянет его и запускает `cryptoportfolio-web` (алиас `web`, сеть `cryptoportfolio`, лимит 1 ГБ) и Caddy
`cryptoportfolio-proxy` (80/443, Let's Encrypt для хоста из `NEXT_PUBLIC_APP_URL`). Новый контейнер сайта
заменяет старый только после healthcheck; неудачный коммит помечается `web-failed` и не повторяется таймером.
Сигналы worker → сайт хранятся в памяти процесса сайта (`@vercel/functions` getCache без Vercel). Контейнеры
ходят на сайт внутри VM: `EXCHANGE_ACTIVITY_URL=http://web:3000/api/worker/activity`; ссылки в сообщениях бота
берутся из `NEXT_PUBLIC_APP_URL` в env worker и триггеров (внутренний адрес в сообщения не попадает).

Поднять сайт на новой машине (часть §6):

1. Порты 80/443: GCP — галочки Allow HTTP/HTTPS traffic у VM (если «fingerprint does not match» — обновить
   страницу и сохранить сразу), у другого провайдера — его firewall.
2. Скопировать со старой VM `~/.config/cryptoportfolio/web.env` (600). Секреты Vercel больше не источник:
   `vercel env pull` отдаёт Sensitive-переменные как `[SENSITIVE]`.
3. Установить скрипт деплоя и запустить полный передеплой:
   `sudo bash -c 'source /etc/cryptoportfolio-worker-deploy.conf; rm -f "$state/deployed"' && sudo /usr/local/sbin/cryptoportfolio-worker-update`.
   В выводе: `Website deployed: <sha>`, `Proxy started for <домен>`.
4. DuckDNS → новый IP; через минуту Caddy получит сертификат.
5. Проверка: `/api/health?db=1` → `db: up`, вход по email и через Telegram, карточка webhook в админке без ошибки.

Смена адреса (свой домен): `WEB_APP_URL` в GitHub (образ пересобрать), `NEXT_PUBLIC_APP_URL`/`NEXTAUTH_URL`/`AUTH_URL`
в `web.env` и `NEXT_PUBLIC_APP_URL` в env worker и триггеров, BotFather → Login Widget (Trusted Origin
`https://<домен>` и redirect `https://<домен>/api/auth/callback/telegram`), затем «Перерегистрировать» webhook
в админке. Память: сайт ~0,2–0,5 ГБ; на GCP VM 06.12 свободно ~2,6 ГБ из 3,9.

Логи: `sudo docker logs cryptoportfolio-web`, `sudo docker logs cryptoportfolio-proxy` (сертификат).

## 6. Переезд VM: GCP → платный VPS (этап E2, декабрь)

### 6.1 Выбор

1. Кандидаты: Варшава (текущая страна, все биржи работают), Украина (основная аудитория,
   все биржи обслуживают Украину; риск перебоев электроэнергии). Германия и Нидерланды —
   рискованно из-за MiCA; США, Сингапур, Гонконг, Канада — исключить (INFRASTRUCTURE.md §5).
2. Требования: KVM, 2 vCPU / 4 ГБ RAM (сайт ~0,2–0,5 ГБ сверх воркеров), 40 ГБ диск, фиксированный IPv4 (желательно
   переносимый между серверами), почасовая оплата для пробы, для Украины — ЦОД с
   ИБП и генераторами.
3. На пробной почасовой VM запустить `node scripts/exchange-geo-probe.mjs`: все строки `OK`.

### 6.2 Подготовка (до дня переезда)

1. Параметризовать `deploy/install-worker-actions.sh` и `deploy/install-worker-update.sh`
   (имя env-файла, пользователь, ветка) — сейчас они ожидают `exchange-dev.env` и `rzhadko`.
2. Собрать на новой VM: Docker, пользователь деплоя, root-owned
   `/usr/local/sbin/cryptoportfolio-worker-update`, env-файлы worker и listener (права 600),
   `web.env` сайта, открытые порты 80/443, NTP. Проверить исходящий IP: `curl -s https://ipinfo.io/ip`.
3. **Добавить новый IP в whitelist каждого биржевого ключа рядом со старым** (биржи
   допускают несколько IP; у Aster — в списке IP API Wallet). Старый IP пока не удалять.
4. В GitHub Environment обновить `WORKER_HOST`, `WORKER_KNOWN_HOSTS` (host key сверять через
   консоль провайдера), при необходимости `WORKER_USER` и SSH-ключ.

### 6.3 День переезда

1. Остановить worker на GCP: `sudo docker stop cryptoportfolio-worker-dev` (или production-имя).
   Отключить там автообновление, чтобы push не запустил его снова.
2. Запустить worker на новой VM (ручной запуск скрипта деплоя или push в ветку).
3. Обновить `EXCHANGE_WORKER_PUBLIC_IP` в `web.env` и env worker (это значение показывается в
   форме подключения), пересоздать контейнеры.
4. Проверить: healthcheck `healthy`; запросы `/api/worker/activity` идут с нового IP
   (`docker logs cryptoportfolio-web`); свежая синхронизация каждой биржи без `IP_RESTRICTED`.
5. Перенести listener (§5), триггеры и сайт: остановить `cryptoportfolio-web` и `cryptoportfolio-proxy` на старой
   VM, сменить A-запись домена на новый IP (TTL заранее 5 мин), Caddy на новой VM сам получит сертификат.

### 6.4 После

- Через несколько дней удалить старый IP из whitelist ключей.
- В GCP удалить VM, диск, статический IP и снимки, чтобы после конца пробного периода ничего
  не начислялось. Проверить Billing GCP.
- Переменные из env-файла читаются только при создании контейнера: после правки env нужен
  новый деплой (новый коммит) или пересоздание контейнера тем же скриптом.

### 6.5 Откат

Старая VM не удаляется до подтверждения. Откат — `docker start` на старой VM, остановка
на новой, возврат `EXCHANGE_WORKER_PUBLIC_IP`. Ключи продолжают работать, потому что старый
IP остаётся в whitelist до конца проверки.

### 6.6 Резервный VPS (по желанию)

Второй дешёвый VPS в другой стране с тем же Docker-образом; его IP тоже в whitelist ключей.
Держать остановленным или «тёплым» без обращений к БД; переключение — запуск контейнера.
Одновременно активным должен быть только один worker (оба писали бы в одну БД).

## 7. Перенос БД (если когда-нибудь понадобится)

Когда стоит переходить: данные > ~1 ГБ, нужна постоянная запись (хранение свечей/тиков), рост
числа пользователей, при котором Neon бодрствует почти весь день (> ~$15/мес на Launch).

| Вариант | Стоимость | Плюсы | Минусы |
| --- | --- | --- | --- |
| Neon Launch без засыпания | ~$19+/мес за 0,25 CU | Ничего не переносить, PITR до 7 дней | Самый дорогой при круглосуточной работе |
| PostgreSQL на VPS | $0 сверху (VPS уже есть) | Без лимитов compute/egress; сайт и БД на одной машине — запросы без сетевой задержки | Бэкапы, обновления и безопасность на вас |
| Supabase Free / Pro | $0 (500 МБ, без бэкапов) / $25 | Всегда включена | Ещё один провайдер; лимиты Free |

Порядок переноса (любой вариант):

1. Поднять целевую БД той же мажорной версии PostgreSQL (сейчас 16), ограничить доступ
   (TLS, сильный пароль, firewall).
2. Окно обслуживания: остановить worker и listener, отключить cron.
3. `pg_dump --format=custom --no-owner` с `DIRECT_URL` (не pooler) → `pg_restore` в целевую БД.
4. Сверить число строк ключевых таблиц и размер; выполнить `/api/health?db=1` против новой БД.
5. Сменить `DATABASE_URL`/`DIRECT_URL` в `web.env` и env worker, listener и триггеров;
   redeploy/пересоздать контейнеры.
6. Проверить вход, кошельки, ленту, биржи (свежая синхронизация).
7. Старую БД держать без изменений 1–2 недели как откат, потом удалить.

Зашифрованные биржевые ключи переносятся вместе с БД и продолжают расшифровываться: AAD
привязан к `userId`/`connectionId`, а они при `pg_dump` не меняются. Keyring шифрования не
менять одновременно с переносом.

## 8. Резервные копии

На Neon Free история восстановления — 6 часов, этого мало.

1. На VM — ежедневный cron/systemd timer: `pg_dump --format=custom` по `DIRECT_URL` (только
   чтение) → сжатие → загрузка в Cloudflare R2 (10 ГБ бесплатно) или Backblaze B2.
2. Хранить 7 ежедневных и 4 еженедельных копии.
3. Раз в месяц пробное восстановление в локальный PostgreSQL (`docker-compose.yml`).
4. Время запуска совместить с окном worker (:00 или :30), чтобы не будить Neon отдельно.

## 9. Резерв оптимизаций (ещё не сделано)

| Что | Эффект | Сложность |
| --- | --- | --- |
| `reserveRequest` (лимит запросов к биржам) хранить в памяти worker, а не писать в БД на каждый запрос | Меньше записей в активном режиме | Низкая |
| `adapter.verify()` не на каждом цикле, а раз в N минут | Меньше запросов к биржам | Низкая |
| `commitResult` писать балансы/позиции только при изменениях | Меньше записей и WAL | Средняя |
| Срок хранения ленты (30 дней) и `NotificationLog`, агрегация старых снимков капитала (INFRASTRUCTURE.md §6; `PriceHistory` удалена 25.10) | −~20 МБ хранения | Низкая, после бэкапа |
| Фото ленты в R2 вместо `bytea` | Меньше размер БД и egress | Средняя |
| Живой канал (§3.4) и WebSocket бирж | Секундные обновления без нагрузки на БД | Высокая |
| Нестабильные e2e на `/en/exchanges` (гидратация #418), Bitget и «queued sync» — проходят при повторе | Нет ложных падений деплоя | Низкая |
| Shield Mode через Aster API Wallet (`v3/positionRisk`) — не проверено, публичный RPC поддержан с 20.10 | Shield для приватных аккаунтов | Средняя, нужна реальная позиция |

## 10. Календарь

| Когда | Что |
| --- | --- |
| 20.10–24.10 | Биржи в production, listener и триггеры на VM, cron-job.org и Render выключены |
| 03.12 | Vercel Hobby на паузе (лимиты CPU и вызовов) |
| 06.12 | Сайт на VM, https://cryptoportfolio.duckdns.org (§5c) |
| Декабрь | Замер скорости сайта; бэкапы с VM (§8); выбор провайдера, проба стран, переезд VM вместе с сайтом (§6) |
| До конца января 2027 | Конец пробного периода GCP — на GCP ничего не должно работать; удалить проект Vercel |
