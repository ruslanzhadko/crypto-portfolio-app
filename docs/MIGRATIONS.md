# Переносы, настройка и экономия — инструкции

Создано 20 октября 2026 года, обновлено 21.10. Здесь собраны пошаговые инструкции для всех запланированных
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

## 1. Текущая инфраструктура и стоимость

| Компонент | Где сейчас (22.10.2026) | Стоимость сейчас | Цель |
| --- | --- | --- | --- |
| Web + API | Vercel Hobby на паузе с 03.12 (лимит CPU и вызовов) → контейнер `cryptoportfolio-web` + Caddy на VM (§5c) | $0 | VM |
| БД | Neon, проект `cryptoportfolio` (`aws-eu-central-1`), ветка `production` (0,25 CU), других веток нет | Launch с 19.10.2026, $0,106/CU·ч, без жёсткого лимита трат | Free с 1.11 (если укладываемся) или Launch $3–8/мес |
| Exchange worker | GCP VM `cryptoportfolio-worker`, `europe-central2-a`, контейнер `cryptoportfolio-worker-production` из `main` | Пробный период GCP (~до января 2027) | Платный VPS в декабре |
| Telegram listener | GCP VM, контейнер `cryptoportfolio-listener-production` из того же образа, деплой из `main`. Render `crypto-telegram-feed` удалён 25.10 | $0 | Без изменений |
| Ценовые триггеры | GCP VM, контейнер `cryptoportfolio-triggers-production` (§5a) с 22.10; `Check triggers` в cron-job.org выключен | $0 | Без изменений |
| `update-prices` | GCP VM, контейнер триггеров зовёт `/api/cron/update-prices` в окне :00/:30 (§5b) с 24.10; задача в cron-job.org выключена | $0, будит БД раз в 30 мин | Без изменений |
| Сигнал «пользователь смотрит» | Runtime Cache (на VM — память процесса сайта), `/api/worker/activity`, опрос worker 10 с при зрителях / 30 с в простое, listener 10 с / 60 с | $0; было ~1M вызовов/мес при опросе 10 с (лимит Hobby 1M) — 02.12 снижено | Без изменений |
| Резервные копии | Ручная, на компьютере владельца (путь — в `docs/private/`) (20.10, до миграции) | $0 | Ежедневно с VM в R2/B2 (§8) |

Бюджет: ориентир $10–15/мес, потолок ~$20. Ожидаемо после всех шагов: VPS ~$5–12 +
резервный VPS ~€4–5 (по желанию) + Neon $0–8.

## 2. Где лежат секреты и настройки (только имена)

| Место | Что там | Кто читает |
| --- | --- | --- |
| VM: `~/.config/cryptoportfolio/exchange-production.env` (600) | Production БД, `EXCHANGES_ENABLED`, пилот, keyring шифрования, fingerprint, IP, `EXCHANGE_WORKER_SIGNAL_SECRET`, `EXCHANGE_ACTIVITY_URL` (production), CoinGecko, `TELEGRAM_BOT_TOKEN` (уведомления по позициям), `DEMO_USER_ID` | Контейнер `cryptoportfolio-worker-production` |
| VM: `~/.config/cryptoportfolio/web.env` (600) | Все переменные сайта (бывший Vercel Production, §5c п. 5) + `AUTH_URL`, `AUTH_TRUST_HOST=true` | Контейнер `cryptoportfolio-web` |
| GitHub → переменная репозитория `WEB_APP_URL` | Публичный адрес сайта, вшивается в образ при сборке | Job `web-image` |
| VM: `/etc/cryptoportfolio-worker-deploy.conf` (root, 600) | `branch=main`, state `/var/lib/cryptoportfolio-worker-production-deploy`, env-файл, имя контейнера | Root-скрипт деплоя |
| VM: `~/.config/cryptoportfolio/telegram-feed.env` (600) | `DATABASE_URL`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_USER_SESSION`, `EXCHANGE_ACTIVITY_URL`, `EXCHANGE_WORKER_SIGNAL_SECRET` (значения без кавычек) | Контейнер `cryptoportfolio-listener-production` |
| VM: `~/.config/cryptoportfolio/price-triggers.env` (600) | `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `COINGECKO_API_KEY` (и `COINGECKO_BASE_URL`, если есть), `EXCHANGE_ACTIVITY_URL`, `EXCHANGE_WORKER_SIGNAL_SECRET`, `CRON_SECRET` (как в Vercel), `DEMO_USER_ID` | Контейнер `cryptoportfolio-triggers-production` |
| GitHub → Environment `worker-preview` | SSH-ключ деплоя, known_hosts, `WORKER_HOST`, `WORKER_USER` для этой VM; с 20.10 используется для деплоя из `main` (`worker-production` не нужен, пока VM одна) | GitHub Actions |
| Neon | Строки подключения веток | — |

Правила: keyring шифрования (`EXCHANGE_ENCRYPTION_KEYS`) у сайта и worker одного окружения
одинаковый и никогда не хранится в БД; старые версии ключа не удалять, пока ими что-то
зашифровано. Секрет сигнала одинаковый в `web.env` и в env worker. Ротация секрета сигнала:
новый в `web.env` и в env worker → пересоздать контейнеры (см. §6.4).

## 3. Neon: возврат на Free 1 ноября

Решение принимается по замерам, а не заранее.

1. После 28.10 открыть Neon → проект → **Monitoring** за последние 3–7 дней: CU·ч в сутки и
   network transfer. Ориентир для Free: в среднем ≤ 2–2,5 CU·ч/сутки на весь проект
   (лимит 100 CU·ч/месяц) и egress заметно меньше 5 ГБ/месяц.
2. Если укладываемся: Billing → **Change plan** → Free. Перед этим убедиться, что в
   организации ≤ 10 веток на проект и хранение ≤ 1 ГБ на проект.
3. Если не укладываемся: остаться на Launch, оставить compute 0,25 CU и уведомление о тратах;
   ожидаемо $3–8/мес.
4. Второй проект организации на Launch тоже тарифицируется. До решения — ограничить его
   compute 0,25 CU и оставить засыпание.

**Разделение организаций**, если Launch нужен надолго, а второй проект должен остаться
бесплатным: создать новую организацию на Launch, перенести туда `cryptoportfolio` (Settings →
General → Transfer project; строки подключения не меняются; перед переносом снять интеграции
проекта), старую организацию перевести на Free. Обратный перенос Launch → Free Neon не
разрешает: тариф целевой организации должен быть не ниже исходной.

## 4. Выпуск бирж в production (этап C) — выполнен 20.10.2026

Как было сделано фактически (пригодится для повторения на новой БД/VM):

- Резервная копия: `pg_dump --format=custom` в контейнере `postgres:16-alpine` по `DIRECT_URL`,
  проверка восстановлением во временный PostgreSQL и сверкой числа строк.
- Схема: `prisma migrate diff --from-url <production DIRECT_URL> --to-schema-datamodel
  prisma/schema.prisma --script` → проверить, что только `CREATE` (никаких `DROP`/`ALTER`
  существующих таблиц) → обернуть в `BEGIN; … COMMIT;` → `prisma db execute`. Повторный diff
  с `--exit-code` = 0. Это точнее, чем `scripts/upgrade-exchanges.ts`.
- Vercel Production: 7 переменных `EXCHANGE*` с **новым** keyring (тестовый не переносился);
  значения добавлялись через stdin `vercel env add`, не печатались.
- VM: production env-файл и `/etc/cryptoportfolio-worker-deploy.conf`; тестовый контейнер
  остановлен с `--restart=no`. Workflow: деплой только из `main`, environment `worker-preview`.
- Грабли: при копировании env из PowerShell в файл попала строка приглашения — Docker
  `--env-file` отказался его читать; в `--env-file` значения **без кавычек** (JSON keyring тоже);
  упавший коммит помечается в `<state>/failed` — удалить метку перед повтором деплоя.
- Ключи бирж подключены заново в интерфейсе production (IP whitelist не менялся).


## 4a. Депозиты и выводы бирж (Т1): миграция `ExchangeTransfer` — применена 22.10.2026

Резервная копия перед ней: `<локальная папка бэкапов>/prod-before-transfers-20261022-1824.dump`
(восстановлена во временный PostgreSQL, число строк всех 26 таблиц совпало).


Что меняется в БД (только добавление, `prisma/exchange-transfers.sql`):
таблица `ExchangeTransfer` и две nullable-колонки `ExchangeConnection.transfersAt`,
`transfersError`. Новый код читает эти колонки, поэтому **миграция идёт до пуша в `main`**,
иначе сайт и worker упадут на запросах к подключениям. Порядок:

1. Резервная копия production и проверка восстановления (как в §4).
2. Проверить, что diff только добавляет: `npx prisma migrate diff --from-url <DIRECT_URL>
   --to-schema-datamodel prisma/schema.prisma --script` — ровно SQL из `prisma/exchange-transfers.sql`.
3. Применить в транзакции: `BEGIN; <prisma/exchange-transfers.sql> COMMIT;` через `prisma db execute --url <DIRECT_URL>`.
4. Повторный diff с `--exit-code` = 0.
5. Пуш в `main` (перед ним снять логи listener и триггеров).

Как работает: worker после успешной синхронизации подключения читает историю не чаще раза в
30 минут (первый раз за год, где биржа отказывает — за 90 дней, §4c; потом с отступом в сутки), пишет только новые или изменившиеся
операции. Поддержаны Binance, Bybit, OKX, Gate, Hyperliquid; Aster, BingX, Bitget — позже. Если
у ключа нет права на историю, код ошибки пишется в `transfersError`, синхронизация балансов не
страдает. Откат: вернуть предыдущий коммит; таблицу и колонки не удалять (аддитивные).

## 4b. Лидеры роста/падения: таблицы снимков — применена 23.10.2026

Резервная копия перед ней: `<локальная папка бэкапов>/prod-before-holdings-20261023-1557.dump` (восстановлена во временный
PostgreSQL, число строк всех 27 таблиц совпало).

Только добавление (`prisma/holding-series.sql`): `TokenHoldingSeries` (строка на пользователя) и
`TokenPriceSeries` (одна строка `global`). Порядок как в §4a: резервная копия с проверкой
восстановления → diff с production ровно равен файлу → `BEGIN; … COMMIT;` через `prisma db execute`
→ повторный diff `--exit-code` = 0 → пуш в `main`. Без таблиц сайт не падает: шаг 5 `update-prices`
пишет ошибку в лог, лидеры показывают прежний расчёт (поэтому миграция шла до пуша в `main`).

Проверка после первого окна: в логе `update-prices` `holdingSnapshots` > 0; предупреждения
`[holdings] … differ from the market 24h change` означают расхождение с CoinGecko/тикером больше 2 п.п.
у позиций, не менявшихся сутки. Откат: вернуть коммит, таблицы не удалять.

## 4c. История переводов бирж за год — применена 25.10.2026

Резервная копия: `<локальная папка бэкапов>/prod-before-transfers-from-20261025-2327.dump` (восстановлена, число строк всех 28 таблиц совпало).
Только добавление (`prisma/transfers-from.sql`): `ExchangeConnection.transfersFrom` — докуда прочитана история.
Порядок как в §4b, колонка добавлена до пуша в `main` (worker читает подключение целиком). После деплоя каждое
подключение один раз читает переводы за 365 дней; если биржа отказывает, — за 90 дней (`lib/exchanges/transfer-store.ts`).

## 4d. Уведомления по позициям — применена 27.10.2026

Резервная копия: `<локальная папка бэкапов>/prod-before-position-alerts-20261027-2156.dump` (восстановлена, число строк
всех 29 таблиц совпало, кроме записей, появившихся после дампа). Только добавление (`prisma/position-alerts.sql`):
`User.positionAlerts`, `NotificationLog.kind`, `NotificationLog.details`. После неё diff с production содержит только
`DROP TABLE "PortfolioCapitalSnapshot_backup_…"` — резервная таблица чистки капитала 23.10, её не трогать.
Worker отправляет сообщения сам: `TELEGRAM_BOT_TOKEN` добавлен в `exchange-production.env` 27.10.

## 4e. Демо-аккаунт (28.10)

Общий аккаунт «только просмотр» (`/demo` → вход одним кликом). Данные создаёт `scripts/demo-seed.ts --yes`
(идемпотентно, только записи демо-пользователя `demo@cryptoportfolio.demo`): два вымышленных кошелька с монетами
по живым ценам, Binance/Bybit/OKX без ключей, триггеры, примеры уведомлений. Скрипт печатает `DEMO_USER_ID`;
его нужно добавить **везде сразу**: Vercel (Production), `exchange-production.env`, `price-triggers.env`.
Без него на VM `update-prices` попробует синхронизировать демо-адреса с блокчейном и сотрёт их балансы.
Как работает: middleware отклоняет любые POST/PUT/PATCH/DELETE демо-аккаунта (`DEMO_READ_ONLY`), кошельки не
ходят в блокчейн (`syncWallet`), транзакции — пример из `lib/demo/wallets.ts`, биржи читает
`DemoExchangeAdapter` (цены — публичный `premiumIndex` Binance), историю капитала за 30 дней worker дорисовывает
один раз вокруг первого снимка. Выключить демо: убрать `DEMO_USER_ID`.

## 4f. Кошельки TON — применена 29.10.2026

Только добавление (`prisma/ton-network.sql`): значение `TON` в enum `Network`. `ALTER TYPE … ADD VALUE` нельзя
использовать в той же транзакции, поэтому файл выполняется сам по себе (`IF NOT EXISTS` — повтор безопасен).
Порядок как в §4b: резервная копия → diff с production ровно равен файлу → `prisma db execute` → повторный diff
`--exit-code` = 0 → пуш в `main`. Без значения сайт работает, но добавить TON-кошелёк нельзя (ошибка enum).
Данные — TonAPI (`lib/services/tonapi.ts`): без ключа ~1 запрос/с; при нехватке добавить `TONAPI_KEY` (Bearer)
в Vercel и `price-triggers.env` (окно `update-prices` синхронизирует кошельки). Нативная монета — Gram (GRAM,
бывший Toncoin), id CoinGecko `the-open-network`, пара Binance `GRAMUSDT` (`TONUSDT` замерла на старой цене).

## 4g. Статистика торговли — применена 29.10.2026

Только добавление (`prisma/closed-trades.sql`): таблица `ClosedTrade` и колонка `ExchangeConnection.tradesAt`.
Порядок как в §4b, **до пуша в `main`**: worker читает подключения целиком (`tradesAt`) и пишет сделки. После деплоя
каждое подключение Bybit/Gate/BingX/KuCoin один раз читает историю закрытых позиций за 30 дней; BingX — по монетам из
журнала доходов (медленно из-за лимита 1 запрос/с, один раз). Итог дня — `positionAlerts.dailySummary`, без миграции.

**4g-2.** `prisma/closed-trade-excluded.sql` — колонка `ClosedTrade.excluded` (сделка вне статистики, например хедж).
Только добавление, `IF NOT EXISTS`; применить **до пуша в `main`**: сайт и worker читают её сразу.

## 5. Telegram listener: Render → VM (этап E1) — выполнен 20–21.10.2026

Как устроено: listener — второй контейнер того же образа (`Dockerfile.exchanges`); скрипт
деплоя `deploy/worker-update.sh` после запуска worker пересоздаёт его из
`telegram-feed.env` (нет файла — listener пропускается; ошибка listener не откатывает
worker; остановка плавная, до 20 с, чтобы он записал удержанные посты). Скрипт на VM —
root-овый, после изменений в репозитории его нужно переустановить вручную:

```bash
sudo bash -c 'source /etc/cryptoportfolio-worker-deploy.conf; git --git-dir="$state/repo.git" show <SHA>:deploy/worker-update.sh > /tmp/w.new && bash -n /tmp/w.new && install -m 0755 /tmp/w.new /usr/local/sbin/cryptoportfolio-worker-update && rm /tmp/w.new'
```

Запуск/перезапуск вручную: `sudo docker rm -f cryptoportfolio-listener-production && sudo /usr/local/sbin/cryptoportfolio-worker-update`
(`docker rm -f` удаляет логи без копии — перед ним сохранить их вручную).
Логи: скрипт (установлен на VM 23.10, коммит 406a1ec) перед пересозданием сохраняет логи worker, listener и
триггеров в `/var/log/cryptoportfolio/<контейнер>-<UTC-время>.log`, по 20 последних на контейнер;
смотреть `sudo ls -lt /var/log/cryptoportfolio | head`.
Диск VM — 19 ГБ: скрипт после успешного деплоя оставляет текущий и предыдущий образ и чистит кэш
сборки старше суток (22.10 диск заполнился и деплой упал с `ENOSPC`). Вручную:
`sudo docker image prune -a -f && sudo docker builder prune -a -f`, затем удалить `<state>/failed`
и запустить скрипт деплоя.
Логи: `sudo docker logs --tail 30 cryptoportfolio-listener-production`; строка «posts are
written at once while the feed is open…» означает, что сигнал настроен.

**Главное правило: одновременно может работать только один процесс с этой сессией.** Второй
экземпляр (например, Render при возобновлении) даёт `AuthKeyDuplicatedError`, и Telegram
аннулирует сессию. Лечение: остановить все копии, получить новую сессию на ПК
(`npm run telegram:feed:auth -- --qr`, QR в Telegram → Устройства), подставить в
`TELEGRAM_USER_SESSION` в `telegram-feed.env`, пересоздать контейнер.

Проверено 21.10: посты идут в ленту (~5 с при открытой ленте), новый канал подхватывается за минуту,
строка «caught up @канал» в логе означает, что пост подобран опросом, а не обновлением Telegram.

Сервис `crypto-telegram-feed` на Render удалён 25.10.

## 5a. Ценовые триггеры: cron-job.org → VM (этап G) — выполнен 22.10.2026

Как устроено: третий контейнер того же образа, `scripts/price-trigger-worker.ts`. Правила в памяти,
читаются из БД в окна :00/:30 и в течение минуты после правки на сайте (метка в Runtime Cache,
поле `triggersVersion` в `/api/worker/activity`). Цены каждые 20 с: Binance, если монеты там нет —
Gate (пары USDT, сверка с CoinGecko ±3%, в тике запрашиваются только нужные пары); остальные —
CoinGecko раз в 10 минут. Процентный триггер срабатывает сразу, как только изменение за выбранный
период (1 мин – 24 ч, порог от 0,1%) достигло порога (скользящее окно), и после срабатывания меряет
заново. В БД пишутся только срабатывания и раз в окно последняя цена. Контейнер стартует, только
если есть `price-triggers.env`; ошибка контейнера не откатывает worker.

Переключение (выполнено 22.10; так же — на новом VPS):

1. Переустановить root-скрипт деплоя (команда в §5, `<SHA>` — коммит в `main`): в нём появился
   запуск контейнера триггеров.
2. Создать env-файл, не печатая значений (токен бота — из Vercel, вводится скрыто):
   ```bash
   cd ~/.config/cryptoportfolio && umask 077 && grep -E '^(DATABASE_URL|COINGECKO_API_KEY|COINGECKO_BASE_URL|EXCHANGE_ACTIVITY_URL|EXCHANGE_WORKER_SIGNAL_SECRET)=' exchange-production.env > price-triggers.env && read -rsp 'TELEGRAM_BOT_TOKEN: ' t && echo "TELEGRAM_BOT_TOKEN=$t" >> price-triggers.env && unset t && echo && cut -d= -f1 price-triggers.env
   ```
3. В cron-job.org **отключить** задачу `Check triggers` (иначе оповещения придут дважды).
4. Запустить: `sudo /usr/local/sbin/cryptoportfolio-worker-update` (тот же коммит — стартует
   только недостающий контейнер). Лог: `sudo docker logs --tail 20 cryptoportfolio-triggers-production`,
   ожидается `started: N active, M coins, X on Binance, Y on Gate`.
5. Проверка: процентный триггер с порогом 0,1% и периодом 1–5 мин на монету с Binance/Gate —
   оповещение в Telegram, строка `[triggers] percent ... sent` в логе. Тестовый триггер удалить.

Откат: `sudo docker rm -f cryptoportfolio-triggers-production`, удалить `price-triggers.env`,
включить задачу в cron-job.org. Эндпоинт `/api/cron/check-triggers` остаётся рабочим.

## 5b. `update-prices`: cron-job.org → VM (этап G, часть 2) — выполнен 24.10.2026

Контейнер триггеров в каждом окне :00/:30 (кроме первого после старта) вызывает
`POST /api/cron/update-prices` на сайте (адрес — из `EXCHANGE_ACTIVITY_URL`, секрет — `CRON_SECRET`)
одновременно со своей работой с БД, поэтому база просыпается один раз за окно. Логика остаётся на
Vercel: синхронизация кошельков старше 4 ч (до 10 за раз, бюджет 30 с), цены CoinGecko только для
монет из кошельков и триггеров (топ-100 больше не обновляется — страница рынка делает это сама),
в БД пишутся только изменившиеся цены и балансы, пачками. Без `CRON_SECRET` вызов выключен
(в логе `CRON_SECRET not set`).

Переключение:

1. Добавить секрет (значение из Vercel → `CRON_SECRET`, вводится скрыто):
   ```bash
   cd ~/.config/cryptoportfolio && read -rsp 'CRON_SECRET: ' t && echo "CRON_SECRET=$t" >> price-triggers.env && unset t && echo && cut -d= -f1 price-triggers.env
   ```
2. Пересоздать контейнер (env читается только при создании):
   `sudo docker rm -f cryptoportfolio-triggers-production && sudo /usr/local/sbin/cryptoportfolio-worker-update`.
   В логе: `wallet prices are updated in every :00/:30 window`.
3. Дождаться окна: строка `[triggers] wallet prices: wallets N, prices X/Y written, ...`.
4. В cron-job.org выключить `update-prices`; через несколько дней удалить обе задачи.

Откат: убрать строку `CRON_SECRET` из env, пересоздать контейнер, включить задачу в cron-job.org.

**Работа на самой VM (17.11, лимит Vercel Hobby):** с `UPDATE_PRICES_LOCAL=1` контейнер выполняет
обновление сам, без функции Vercel. Добавить ключи (значения из Vercel, вводятся скрыто; пустой ввод
пропускает ключ) и пересоздать контейнер, как в п. 2:
```bash
cd ~/.config/cryptoportfolio && grep -E '^(EXCHANGES_ENABLED|EXCHANGES_PILOT_USER_IDS)=' exchange-production.env >> price-triggers.env && for k in ANKR_API_KEY ETHERSCAN_API_KEY HELIUS_API_KEY TONAPI_KEY ROBINHOOD_BLOCKSCOUT_API_KEY; do read -rsp "$k: " t; echo; [ -n "$t" ] && echo "$k=$t" >> price-triggers.env; done; unset t; echo UPDATE_PRICES_LOCAL=1 >> price-triggers.env && cut -d= -f1 price-triggers.env
```
В логе: `wallet prices are updated in every :00/:30 window here (UPDATE_PRICES_LOCAL)`. Откат: удалить
строку `UPDATE_PRICES_LOCAL=1`, пересоздать контейнер.

## 5c. Сайт: Vercel → VM (декабрь 2026)

Причина: 03.12 Vercel Hobby поставил проект на паузу (Active CPU 7 ч из 4, вызовы 1M из 1M).
Образ сайта `ghcr.io/ruslanzhadko/crypto-portfolio-app-web:<sha>` (`Dockerfile.web`, standalone) собирает
GitHub Actions (job `web-image`, только если задана переменная репозитория `WEB_APP_URL`); скрипт деплоя
на VM тянет его, запускает `cryptoportfolio-web` (алиас `web`, сеть `cryptoportfolio`, лимит 1 ГБ) и Caddy
`cryptoportfolio-proxy` (80/443, сертификат Let's Encrypt для хоста из `NEXT_PUBLIC_APP_URL`). Новый
контейнер сайта заменяет старый только после healthcheck; неудачный коммит помечается `web-failed`.
Runtime Cache вне Vercel — память процесса (`@vercel/functions`), сигналы worker → сайт работают как раньше.
Cron Vercel больше не нужны: цены и триггеры уже на VM (§5a, §5b).

1. **Адрес (решение 06.12): поддомен DuckDNS**, позже — свой домен (~$10/год). duckdns.org → войти (GitHub/Google)
   → создать `<имя>.duckdns.org` → в поле `current ip` вписать IP VM → update ip. IP VM статический, программа
   обновления IP не нужна; при переезде на VPS (§6) здесь же меняется IP — адрес, вход Google/Telegram, webhook и
   сессии остаются. Проверка: `nslookup <имя>.duckdns.org` возвращает IP VM. Не `sslip.io`: там адрес зависит от IP.
   Переход на свой домен позже: новый `WEB_APP_URL` и адрес в `web.env`, шаг 8 заново.
2. **Порты** (Cloud Shell):
   `gcloud compute firewall-rules create cryptoportfolio-web --allow tcp:80,tcp:443,udp:443 --target-tags cryptoportfolio-web`
   и `gcloud compute instances add-tags cryptoportfolio-worker --zone europe-central2-a --tags cryptoportfolio-web`.
3. **GitHub:** Settings → Secrets and variables → Actions → Variables: `WEB_APP_URL=https://<адрес>`.
   После первого push в `main` с этой переменной: Packages → `crypto-portfolio-app-web` → Package settings →
   Change visibility → **Public** (в образе нет секретов; VM тянет его без логина).
4. **Память VM:** `free -m`; если свободно меньше ~1,2 ГБ — swap 2 ГБ
   (`sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab`).
5. **Env сайта.** На своём ПК: `vercel env pull web.env --environment production`. Docker не снимает
   кавычки и не должен видеть `VERCEL*` (иначе сайт грузит скрипты Vercel Analytics), поэтому:
   `grep -v '^VERCEL' web.env | grep -v '^#' | sed -E 's/^([A-Za-z0-9_]+)="(.*)"$/\1=\2/' > web.clean.env`.
   Заменить/добавить: `NEXT_PUBLIC_APP_URL`, `NEXTAUTH_URL`, `AUTH_URL` = новый адрес, `AUTH_TRUST_HOST=true`.
   Загрузить на VM (кнопка Upload в SSH-окне GCP) в `~/.config/cryptoportfolio/web.env`, `chmod 600`,
   на ПК оба файла удалить.
6. **Worker, listener, триггеры** ходят на сайт внутри VM: в `exchange-production.env`, `telegram-feed.env`,
   `price-triggers.env` → `EXCHANGE_ACTIVITY_URL=http://web:3000/api/worker/activity`.
7. **Скрипт деплоя** переустановить (команда из §5 с SHA коммита этого этапа), затем полный передеплой, чтобы
   все контейнеры перечитали env и вошли в сеть:
   `sudo bash -c 'source /etc/cryptoportfolio-worker-deploy.conf; rm -f "$state/deployed"' && sudo /usr/local/sbin/cryptoportfolio-worker-update`.
   В выводе: `Website deployed: <sha>`, `Proxy started for <домен>`.
8. **Внешние сервисы:** Google Cloud Console → OAuth client → добавить origin `https://<адрес>` и redirect
   `https://<адрес>/api/auth/callback/google`; BotFather → бот → разрешённый домен/redirect для входа через
   Telegram; после входа админом — «Установить webhook» в админке (берёт `NEXT_PUBLIC_APP_URL`).
9. **Проверка:** `https://<адрес>/api/health?db=1` → `db: up`; вход; страница бирж обновляется;
   `sudo docker logs --tail 50 cryptoportfolio-worker-production` без ошибок activity.
10. **Vercel:** Settings → Git → Disconnect (иначе после сброса лимита он снова начнёт собирать `main`);
    проект удалить, когда VM-версия поработает неделю.

Логи: `sudo docker logs cryptoportfolio-web`, `sudo docker logs cryptoportfolio-proxy` (выпуск сертификата).
Откат на Vercel: только после сброса лимита или на Pro; вернуть `EXCHANGE_ACTIVITY_URL` и Git-подключение.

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
| PostgreSQL на VPS | $0 сверху (VPS уже есть) | Без лимитов compute/egress | Бэкапы, обновления, безопасность, TLS и пул соединений (PgBouncer) на вас; Vercel-функции ходят к БД через интернет |
| Supabase Free / Pro | $0 (500 МБ, без бэкапов) / $25 | Всегда включена | Ещё один провайдер; лимиты Free |

Порядок переноса (любой вариант):

1. Поднять целевую БД той же мажорной версии PostgreSQL (сейчас 16), ограничить доступ
   (TLS, сильный пароль, firewall).
2. Окно обслуживания: остановить worker и listener, отключить cron.
3. `pg_dump --format=custom --no-owner` с `DIRECT_URL` (не pooler) → `pg_restore` в целевую БД.
4. Сверить число строк ключевых таблиц и размер; выполнить `/api/health?db=1` против новой БД.
5. Сменить `DATABASE_URL`/`DIRECT_URL` в Vercel (Production), env worker и listener;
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

## 10. Календарь решений

| Когда | Что |
| --- | --- |
| 20.10 | Этапы A–C выполнены: биржи в production, превью отключены |
| 20–21.10 | Уборка тестового окружения выполнена; listener на VM |
| 22.10 | Ценовые триггеры на VM, `Check triggers` в cron-job.org выключен; депозиты/выводы бирж (§4a) |
| 23.10 | Таблицы лидеров роста (§4b) |
| 24.10 | `update-prices` с VM (§5b), обе задачи cron-job.org выключены |
| 25.10 | Render удалён; `PriceHistory` удалена; история переводов бирж за год (§4c) |
| 27.10 | Уведомления по позициям (§4d) |
| 28–31 октября | Снять графики Neon, решить Free/Launch |
| 1 ноября | Смена тарифа Neon (если решено) |
| Ноябрь | Уведомления по позициям (этап 1), затем живой канал |
| 03.12 | Vercel Hobby на паузе; сайт переезжает на VM (§5c) |
| Декабрь | Выбор провайдера, проба стран, переезд VM вместе с сайтом (§6), удаление ресурсов GCP |
| Январь 2027 | Конец пробного периода GCP — к этому моменту на GCP ничего не должно работать |
