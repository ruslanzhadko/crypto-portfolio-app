export type ChangelogLocale = "ru" | "uk" | "en";

export interface ChangelogEntry {
  /** ISO date of the release. Newest entry first. */
  date: string;
  title: Record<ChangelogLocale, string>;
  items: Record<ChangelogLocale, string[]>;
}

/**
 * Product changelog: only noticeable features and important fixes, a few short lines each.
 * Not for styling tweaks, refactors, infrastructure or small bug fixes (see CLAUDE.md).
 */
export const CHANGELOG: ChangelogEntry[] = [
  {
    date: "2026-12-09",
    title: {
      ru: "Графики баланса в Telegram, быстрее после открытия",
      uk: "Графіки балансу в Telegram, швидше після відкриття",
      en: "Balance charts in Telegram, faster on open",
    },
    items: {
      ru: [
        "Сводка баланса в Telegram присылает график за день после полуночи, за неделю по воскресеньям и за календарный месяц в его последний день. Перед отправкой данные перепроверяются, сбои чтения и переводы между своими счетами сглаживаются.",
        "После открытия сайта балансы бирж начинают обновляться сразу, а не через полминуты.",
        "Перевод со своего кошелька на свою биржу больше не учитывается дважды в сводке баланса в Telegram.",
        "Если основной провайдер данных о кошельках недоступен, балансы читаются через запасной, а токены не пропадают из портфеля.",
        "Несуществующие страницы и ошибки показываются понятной страницей на вашем языке с кнопкой повтора.",
      ],
      uk: [
        "Зведення балансу в Telegram надсилає графік за день після півночі, за тиждень щонеділі та за календарний місяць у його останній день. Перед надсиланням дані перевіряються, збої читання та перекази між своїми рахунками згладжуються.",
        "Після відкриття сайту баланси бірж починають оновлюватися одразу, а не через пів хвилини.",
        "Переказ зі свого гаманця на свою біржу більше не враховується двічі у зведенні балансу в Telegram.",
        "Якщо основний провайдер даних про гаманці недоступний, баланси читаються через запасний, а токени не зникають з портфеля.",
        "Неіснуючі сторінки та помилки показуються зрозумілою сторінкою вашою мовою з кнопкою повтору.",
      ],
      en: [
        "The Telegram balance report sends a chart of the day after midnight, of the week on Sundays and of the calendar month on its last day. Data is rechecked before sending; failed reads and transfers between your own accounts are smoothed out.",
        "Exchange balances start refreshing as soon as you open the site, not half a minute later.",
        "A transfer from your own wallet to your own exchange is no longer counted twice in the Telegram balance report.",
        "When the main wallet data provider is down, balances are read from a backup one and tokens no longer drop out of the portfolio.",
        "Missing pages and errors show a clear page in your language with a retry button.",
      ],
    },
  },
  {
    date: "2026-12-08",
    title: {
      ru: "Капитал точнее, кошельки быстрее",
      uk: "Капітал точніший, гаманці швидші",
      en: "More accurate capital, faster wallets",
    },
    items: {
      ru: [
        "Кошелёк, который долго не синхронизировался, больше не даёт ложный скачок в изменении за день: такой скачок показан отдельным событием.",
        "Депозит на биржу со своего кошелька распознаётся как перевод между своими счетами, а не как приход извне.",
        "Баланс кошелька обновляется в течение получаса после новой транзакции, а не раз в 4 часа; при сбое провайдера видно понятное сообщение.",
      ],
      uk: [
        "Гаманець, який довго не синхронізувався, більше не дає хибного стрибка у зміні за день: такий стрибок показано окремою подією.",
        "Депозит на біржу зі свого гаманця розпізнається як переказ між своїми рахунками, а не як надходження ззовні.",
        "Баланс гаманця оновлюється протягом пів години після нової транзакції, а не раз на 4 години; при збої провайдера видно зрозуміле повідомлення.",
      ],
      en: [
        "A wallet that went long without syncing no longer shows a false jump in the daily change: the jump is listed as a separate event.",
        "A deposit to an exchange from your own wallet is recognised as a move between your accounts, not money from outside.",
        "A wallet balance refreshes within half an hour of a new transaction instead of every 4 hours; provider outages show a clear message.",
      ],
    },
  },
  {
    date: "2026-11-27",
    title: {
      ru: "Переводы бирж и кошельков в Telegram",
      uk: "Перекази бірж і гаманців у Telegram",
      en: "Exchange and wallet transfers in Telegram",
    },
    items: {
      ru: [
        "Бот сообщает о каждом депозите и выводе на подключённых биржах за 1–2 минуты, при любой сумме.",
        "Когда перевод выполнен, сообщение обновляется; вывод на свой кошелёк подписан его названием.",
        "Отправки и поступления на кошельках приходят раз в 30 минут, спам не присылается.",
      ],
      uk: [
        "Бот повідомляє про кожен депозит і виведення на підключених біржах за 1–2 хвилини, за будь-якої суми.",
        "Коли переказ виконано, повідомлення оновлюється; виведення на свій гаманець підписане його назвою.",
        "Надсилання й надходження на гаманцях приходять раз на 30 хвилин, спам не надсилається.",
      ],
      en: [
        "The bot reports every deposit and withdrawal on connected exchanges within 1–2 minutes, of any size.",
        "The message updates once the transfer completes; a withdrawal to your own wallet shows its name.",
        "Wallet sends and receives arrive every 30 minutes, spam is left out.",
      ],
    },
  },
  {
    date: "2026-11-21",
    title: {
      ru: "Aster: капитал с USD1 в залоге",
      uk: "Aster: капітал з USD1 у заставі",
      en: "Aster: equity with USD1 collateral",
    },
    items: {
      ru: [
        "Остаток USD1 на фьючерсах Aster больше не скрывает капитал и PnL всего счёта: USD1 теперь оценивается.",
        "Если у монеты нет цены, считается остальной капитал, а не прочерк.",
      ],
      uk: [
        "Залишок USD1 на ф'ючерсах Aster більше не приховує капітал і PnL усього рахунку: USD1 тепер оцінюється.",
        "Якщо монета не має ціни, рахується решта капіталу, а не прочерк.",
      ],
      en: [
        "A USD1 remainder on Aster futures no longer hides the whole account's equity and PnL: USD1 is now priced.",
        "If a coin has no price, the rest of the equity is counted instead of a dash.",
      ],
    },
  },
  {
    date: "2026-11-02",
    title: {
      ru: "Статистика за вчера",
      uk: "Статистика за вчора",
      en: "Statistics for yesterday",
    },
    items: {
      ru: ["В статистике появился период «Вчера», в Telegram-боте тоже: кнопка и команда /yesterday."],
      uk: ["У статистиці з'явився період «Вчора», у Telegram-боті теж: кнопка і команда /yesterday."],
      en: ["Statistics now has a Yesterday period, in the Telegram bot too: a button and the /yesterday command."],
    },
  },
  {
    date: "2026-10-31",
    title: {
      ru: "Точные цены закрытых сделок",
      uk: "Точні ціни закритих угод",
      en: "Accurate prices of closed trades",
    },
    items: {
      ru: [
        "Цена выхода, размер, время и длительность закрытой сделки теперь берутся из истории биржи, а не из последнего опроса.",
        "Сообщение в Telegram и статистика исправляются сами в течение нескольких минут после закрытия.",
      ],
      uk: [
        "Ціна виходу, розмір, час і тривалість закритої угоди тепер беруться з історії біржі, а не з останнього опитування.",
        "Повідомлення в Telegram і статистика виправляються самі протягом кількох хвилин після закриття.",
      ],
      en: [
        "Exit price, size, time and duration of a closed trade now come from the exchange's history, not the last poll.",
        "The Telegram message and the statistics correct themselves within minutes of the close.",
      ],
    },
  },
  {
    date: "2026-10-31",
    title: {
      ru: "Позиции в Telegram-боте",
      uk: "Позиції в Telegram-боті",
      en: "Positions in the Telegram bot",
    },
    items: {
      ru: [
        "Команда /positions показывает открытые позиции: PnL, размер и расстояние до ликвидации.",
        "Кнопка «Обновить» запрашивает свежие данные с биржи.",
      ],
      uk: [
        "Команда /positions показує відкриті позиції: PnL, розмір і відстань до ліквідації.",
        "Кнопка «Оновити» запитує свіжі дані з біржі.",
      ],
      en: [
        "The /positions command shows open positions: PnL, size and distance to liquidation.",
        "The Refresh button requests fresh data from the exchange.",
      ],
    },
  },
  {
    date: "2026-10-30",
    title: {
      ru: "Итог закрытия сверяется с биржей",
      uk: "Підсумок закриття звіряється з біржею",
      en: "Closing results are checked with the exchange",
    },
    items: {
      ru: [
        "Если итог закрытия был оценкой «≈», бот позже сверит его с биржей и сам поправит сообщение в Telegram, журнал уведомлений и статистику.",
      ],
      uk: [
        "Якщо підсумок закриття був оцінкою «≈», бот згодом звірить його з біржею та сам виправить повідомлення в Telegram, журнал сповіщень і статистику.",
      ],
      en: [
        "When a closing result was an estimate (≈), the bot later checks it with the exchange and corrects the Telegram message, the alert log and the statistics.",
      ],
    },
  },
  {
    date: "2026-10-30",
    title: {
      ru: "Полная статистика новых подключений",
      uk: "Повна статистика нових підключень",
      en: "Complete statistics for new connections",
    },
    items: {
      ru: [
        "У новых подключений BingX, Binance и Aster в статистике больше не пропадают сделки, закрытые незадолго до подключения.",
      ],
      uk: [
        "У нових підключень BingX, Binance та Aster у статистиці більше не зникають угоди, закриті незадовго до підключення.",
      ],
      en: [
        "New BingX, Binance and Aster connections no longer miss trades closed shortly before they were added.",
      ],
    },
  },
  {
    date: "2026-10-30",
    title: {
      ru: "Защита от ложных скачков цены",
      uk: "Захист від хибних стрибків ціни",
      en: "Protection from false price spikes",
    },
    items: {
      ru: [
        "Резкое изменение цены монеты без CoinGecko теперь сверяется с биржей Gate, поэтому ложный скачок не попадёт в баланс и на график.",
      ],
      uk: [
        "Різку зміну ціни монети без CoinGecko тепер звіряємо з біржею Gate, тому хибний стрибок не потрапить у баланс і на графік.",
      ],
      en: [
        "A sharp price move of a coin without CoinGecko is now checked against the Gate exchange, so a false spike stays out of balances and charts.",
      ],
    },
  },
  {
    date: "2026-10-30",
    title: {
      ru: "Хеджи вне статистики",
      uk: "Хеджі поза статистикою",
      en: "Hedges out of the statistics",
    },
    items: {
      ru: [
        "Закрытую сделку можно не учитывать в статистике — например, шорт, закрывающий покупку на споте. Кнопка с глазом в списке сделок; итог дня и бот её тоже не считают.",
      ],
      uk: [
        "Закриту угоду можна не враховувати в статистиці — наприклад, шорт, що закриває купівлю на споті. Кнопка з оком у списку угод; підсумок дня й бот її теж не рахують.",
      ],
      en: [
        "A closed trade can be left out of the statistics, such as a short hedging a spot buy. The eye button in the trade list; the daily summary and the bot skip it too.",
      ],
    },
  },
  {
    date: "2026-10-29",
    title: {
      ru: "Статистика торговли, KuCoin и кошельки TON",
      uk: "Статистика торгівлі, KuCoin і гаманці TON",
      en: "Trading statistics, KuCoin and TON wallets",
    },
    items: {
      ru: [
        "Вкладка «Статистика» на странице «Позиции»: итог, доля прибыльных сделок, график по дням, разбивка по биржам, счетам и монетам, фильтры. Bybit, Gate, BingX и KuCoin — с историей за прошлый месяц.",
        "Итог дня в Telegram: после полуночи по Киеву — сумма закрытых за сутки сделок, лучшая и худшая. Включается в «Уведомления» → «Позиции».",
        "Статистика в Telegram-боте: команды /stats, /today, /week, /month и кнопки периодов под сообщением.",
        "Поддержан Lighter: счета по адресу кошелька подключаются сами — капитал, залог и позиции основного счёта и субаккаунтов.",
        "Поддержана биржа KuCoin: спот и USDT/USDC-фьючерсы с позициями, уведомления по позициям с точным итогом закрытия, депозиты и выводы.",
        "Можно добавить кошелёк TON: баланс Gram, джеттоны с ценами и история операций; поддельные джеттоны уходят в спам. Сеть TON видна на обзоре, в распределении по сетям и в фильтрах.",
        "Депозит из кошелька в Aster показывается как перевод на биржу, а не как обычная отправка.",
        "Уведомления на сайте закрываются, когда заканчивается полоска времени, даже если окно не в фокусе.",
      ],
      uk: [
        "Вкладка «Статистика» на сторінці «Позиції»: підсумок, частка прибуткових угод, графік за днями, розбивка за біржами, рахунками й монетами, фільтри. Bybit, Gate, BingX і KuCoin — з історією за минулий місяць.",
        "Підсумок дня в Telegram: після півночі за Києвом — сума закритих за добу угод, найкраща й найгірша. Вмикається в «Сповіщення» → «Позиції».",
        "Статистика в Telegram-боті: команди /stats, /today, /week, /month і кнопки періодів під повідомленням.",
        "Підтримано Lighter: рахунки за адресою гаманця підключаються самі — капітал, застава й позиції основного рахунку та субакаунтів.",
        "Підтримано біржу KuCoin: спот і USDT/USDC-ф'ючерси з позиціями, сповіщення по позиціях із точним підсумком закриття, депозити й виведення.",
        "Можна додати гаманець TON: баланс Gram, джеттони з цінами та історія операцій; підроблені джеттони йдуть у спам. Мережа TON видна в огляді, у розподілі за мережами та у фільтрах.",
        "Депозит із гаманця в Aster показується як переказ на біржу, а не як звичайне відправлення.",
        "Сповіщення на сайті закриваються, коли закінчується смужка часу, навіть якщо вікно не у фокусі.",
      ],
      en: [
        "A Statistics tab on the Positions page: result, win rate, a by-day chart, a breakdown by exchange, account and coin, and filters. Bybit, Gate, BingX and KuCoin include last month's history.",
        "Daily summary in Telegram: after midnight Kyiv time, the day's closed trades with the best and the worst. Turn it on in Notifications → Positions.",
        "Statistics in the Telegram bot: /stats, /today, /week, /month and period buttons under the message.",
        "Lighter is supported: accounts are linked by wallet address on their own — equity, collateral and positions of the main account and sub-accounts.",
        "KuCoin is supported: spot and USDT/USDC futures with positions, position alerts with the exact close result, deposits and withdrawals.",
        "You can add a TON wallet: Gram balance, jettons with prices and transaction history; fake jettons go to spam. TON shows on the overview, in the network breakdown and in filters.",
        "A deposit from a wallet to Aster shows as a transfer to the exchange, not as a plain send.",
        "Site alerts close when their timer bar runs out, even if the window is not focused.",
      ],
    },
  },
  {
    date: "2026-10-28",
    title: {
      ru: "Уведомления на сайте, PnL и безубыток BingX",
      uk: "Сповіщення на сайті, PnL і беззбиток BingX",
      en: "On-site alerts, BingX PnL and break-even",
    },
    items: {
      ru: [
        "Сработавшие триггеры и уведомления по позициям всплывают справа на открытой странице сайта, рядом с сообщением в Telegram.",
        "Страница «Уведомления» открывается на журнале; триггеры и позиции — отдельные карточки с подписью и состоянием. Порог «ликвидация близко» можно задать свой, от 1 до 50%.",
        "Появилось демо: страница /demo открывает пример портфеля с кошельками, биржами, позициями и уведомлениями — без регистрации, только просмотр.",
        "На Binance, Bybit, BingX и Aster с API-ключом итог закрытой позиции берётся из истории биржи — точная цифра вместо оценки.",
        "Сообщение о закрытии позиции зелёное или красное по итогу, учитывает фандинг, комиссии и частичные фиксации и показывает, сколько позиция была открыта. Замена API-ключа больше не присылает ложных «позиция закрыта».",
        "Уведомление «плюс / минус» больше не дёргается от колебаний PnL в центы; в журнале у позиций подписан объём.",
        "Позиция на монете премаркета больше не останавливает обновление всего счёта Bybit. У позиций Aster, подключённых по адресу кошелька, появились цены входа и маркировки.",
        "У позиций BingX появились реализованный PnL и цена безубытка, в том числе когда ордер выставлен заранее или исполнялся несколько недель.",
        "Продажа токена за ETH показывается как своп («ZC → ETH»), даже если сделка старая или прошла через агрегатор.",
        "Перевод между своим кошельком и биржей больше не рисует на графике капитала ложный скачок; вводы и выводы отмечены на графике точками.",
      ],
      uk: [
        "Спрацьовані тригери та сповіщення по позиціях спливають праворуч на відкритій сторінці сайту, поруч із повідомленням у Telegram.",
        "Сторінка «Сповіщення» відкривається на журналі; тригери й позиції — окремі картки з підписом і станом. Поріг «ліквідація близько» можна задати свій, від 1 до 50%.",
        "З'явилося демо: сторінка /demo відкриває приклад портфеля з гаманцями, біржами, позиціями та сповіщеннями — без реєстрації, лише перегляд.",
        "На Binance, Bybit, BingX та Aster з API-ключем підсумок закритої позиції береться з історії біржі — точна цифра замість оцінки.",
        "Повідомлення про закриття позиції зелене або червоне за підсумком, враховує фандинг, комісії й часткові фіксації та показує, скільки позиція була відкрита. Заміна API-ключа більше не надсилає хибних «позицію закрито».",
        "Сповіщення «плюс / мінус» більше не смикається від коливань PnL у центи; у журналі в позицій підписано обсяг.",
        "Позиція на монеті премаркету більше не зупиняє оновлення всього рахунку Bybit. У позицій Aster, підключених за адресою гаманця, з'явилися ціни входу й маркування.",
        "У позицій BingX з'явилися реалізований PnL і ціна беззбитку, зокрема коли ордер виставлено заздалегідь або він виконувався кілька тижнів.",
        "Продаж токена за ETH показується як своп («ZC → ETH»), навіть якщо угода давня або пройшла через агрегатор.",
        "Переказ між своїм гаманцем і біржею більше не малює на графіку капіталу хибний стрибок; внесення й виведення позначено на графіку точками.",
      ],
      en: [
        "Fired triggers and position alerts pop up on the right of any open page of the site, next to the Telegram message.",
        "The Notifications page opens on the log; triggers and positions are separate cards with a caption and their state. The liquidation threshold can be any value from 1 to 50%.",
        "A demo is here: /demo opens a sample portfolio with wallets, exchanges, positions and alerts, no sign-up, view only.",
        "On Binance, Bybit, BingX and Aster with an API key the result of a closed position comes from the exchange history: an exact figure instead of an estimate.",
        "The position closed message is green or red by its result, includes funding, fees and partial closes, and shows how long the position was open. Replacing an API key no longer sends false “position closed” alerts.",
        "The profit / loss alert no longer flips on cents of PnL noise; position rows in the log label their size.",
        "A pre-market position no longer stops the whole Bybit account from updating. Aster positions linked by wallet address now show entry and mark prices.",
        "BingX positions now show realized PnL and the break-even price, including orders placed in advance or filled over several weeks.",
        "Selling a token for ETH shows as a swap (“ZC → ETH”), even for older trades or ones routed through an aggregator.",
        "Moving money between your own wallet and an exchange no longer draws a false jump on the capital chart; deposits and withdrawals are marked on it with dots.",
      ],
    },
  },
  {
    date: "2026-10-27",
    title: {
      ru: "BingX подключается, суммы бирж не пропадают",
      uk: "BingX підключається, суми бірж не зникають",
      en: "BingX connects, exchange totals stay visible",
    },
    items: {
      ru: [
        "Ключи BingX больше не застревают на «Биржа временно недоступна»: проверка прав понимает формат, в котором их сейчас отдаёт BingX.",
        "Суммы по биржам и PnL позиций больше не превращаются в «—», когда заканчивается месячный лимит сервиса цен.",
        "Позиции можно сгруппировать по биржам: блок на каждую биржу с объёмом и PnL. BingX появился в фильтре бирж.",
      ],
      uk: [
        "Ключі BingX більше не зависають на «Біржа тимчасово недоступна»: перевірка прав розуміє формат, у якому їх зараз віддає BingX.",
        "Суми по біржах і PnL позицій більше не перетворюються на «—», коли закінчується місячний ліміт сервісу цін.",
        "Позиції можна згрупувати за біржами: блок на кожну біржу з обсягом і PnL. BingX з'явився у фільтрі бірж.",
      ],
      en: [
        "BingX keys no longer get stuck on “The exchange is temporarily unavailable”: the permission check understands the format BingX now returns.",
        "Exchange totals and position PnL no longer turn into “—” when the price service runs out of its monthly quota.",
        "Positions can be grouped by exchange: one block per exchange with its size and PnL. BingX is now in the exchange filter.",
      ],
    },
  },
  {
    date: "2026-10-27",
    title: {
      ru: "Уведомления по позициям на биржах",
      uk: "Сповіщення по позиціях на біржах",
      en: "Notifications for exchange positions",
    },
    items: {
      ru: [
        "На странице «Уведомления» появилась вкладка «Позиции»: открытие и закрытие позиции, близкая ликвидация, переход позиции в плюс или минус.",
        "Позиции проверяются примерно раз в 15 секунд, даже когда сайт закрыт. Сообщения приходят в Telegram и в журнал алертов.",
        "Порог ликвидации выбирается (5–20%), а любой счёт можно исключить. Страница настроек стала компактнее: две колонки и сводка уведомлений.",
      ],
      uk: [
        "На сторінці «Сповіщення» з'явилася вкладка «Позиції»: відкриття й закриття позиції, близька ліквідація, перехід позиції в плюс або мінус.",
        "Позиції перевіряються приблизно раз на 15 секунд, навіть коли сайт закрито. Повідомлення надходять у Telegram і в журнал алертів.",
        "Поріг ліквідації можна вибрати (5–20%), а будь-який рахунок — виключити. Сторінка налаштувань стала компактнішою: дві колонки й зведення сповіщень.",
      ],
      en: [
        "The Notifications page has a new Positions tab: a position opened or closed, liquidation getting close, a position going into profit or loss.",
        "Positions are checked about every 15 seconds, even when the site is closed. Alerts arrive in Telegram and in the alert log.",
        "The liquidation threshold is adjustable (5–20%), and any account can be excluded. Settings are more compact: two columns and a notifications summary.",
      ],
    },
  },
  {
    date: "2026-10-27",
    title: {
      ru: "Единый вид обзора для кошельков и бирж",
      uk: "Єдиний вигляд огляду для гаманців і бірж",
      en: "One overview layout for wallets and exchanges",
    },
    items: {
      ru: [
        "Вкладки «Всё», «Кошельки» и «Биржи» в обзоре устроены одинаково: транзакции слева, графики распределения и источники капитала справа.",
        "Лидеры роста и падения и распределение активов теперь есть и для бирж. На вкладке «Биржи» график показывает распределение по биржам, на «Всё» — по сетям и биржам вместе.",
        "«Настроить обзор» включает и выключает эти блоки на всех трёх вкладках.",
      ],
      uk: [
        "Вкладки «Усе», «Гаманці» та «Біржі» в огляді влаштовані однаково: транзакції ліворуч, графіки розподілу та джерела капіталу праворуч.",
        "Лідери зростання й падіння та розподіл активів тепер є й для бірж. На вкладці «Біржі» графік показує розподіл по біржах, на «Усе» — по мережах і біржах разом.",
        "«Налаштувати огляд» вмикає й вимикає ці блоки на всіх трьох вкладках.",
      ],
      en: [
        "The All, Wallets and Exchanges tabs of the overview share one layout: transactions on the left, allocation charts and capital sources on the right.",
        "Top gainers and losers and asset allocation now cover exchanges too. The Exchanges tab shows allocation by exchange; All shows networks and exchanges together.",
        "Customize overview turns these blocks on and off on all three tabs.",
      ],
    },
  },
  {
    date: "2026-10-26",
    title: {
      ru: "Гайд по подключению бирж и Gate Earn",
      uk: "Гайд із підключення бірж і Gate Earn",
      en: "Exchange connection guide and Gate Earn",
    },
    items: {
      ru: [
        "Новая страница «Как подключить»: где создать API-ключ на каждой бирже и какие права включить. Ссылка есть в форме подключения, в меню «Ещё» и на главной.",
        "Gate: баланс Simple Earn входит в капитал и подписан «Earn» (нужно право Earn «только чтение» в ключе).",
        "В позиции рядом со ставкой следующего funding показана ожидаемая сумма в долларах: получите вы или заплатите.",
        "Суммы и проценты на странице позиций меняются плавно, а не скачком.",
      ],
      uk: [
        "Нова сторінка «Як підключити»: де створити API-ключ на кожній біржі та які права ввімкнути. Посилання є у формі підключення, в меню «Ще» і на головній.",
        "Gate: баланс Simple Earn входить у капітал і підписаний «Earn» (потрібне право Earn «лише читання» в ключі).",
        "У позиції поруч зі ставкою наступного funding показана очікувана сума в доларах: отримаєте ви чи заплатите.",
        "Суми й відсотки на сторінці позицій змінюються плавно, а не стрибком.",
      ],
      en: [
        "New \"How to connect\" page: where to create an API key on each exchange and which permissions to enable. Linked from the connection form, the More menu and the home page.",
        "Gate: the Simple Earn balance counts in your capital and is labelled Earn (the key needs the Earn read-only permission).",
        "A position shows the expected next funding payment in dollars beside the rate: whether you receive or pay.",
        "Amounts and percentages on the positions page change smoothly instead of jumping.",
      ],
    },
  },
  {
    date: "2026-10-25",
    title: {
      ru: "Депозиты и выводы бирж в последних транзакциях",
      uk: "Депозити та виведення бірж в останніх транзакціях",
      en: "Exchange deposits and withdrawals in recent transactions",
    },
    items: {
      ru: [
        "На вкладке «Всё» обзора — один список транзакций кошельков и переводов бирж, по времени.",
        "Переключатель «Всё / Кошельки / Биржи», фильтры по счёту, сети и типу; ожидающие и неудачные переводы помечены.",
        "Переводы между своими кошельками и биржами показываются одной строкой «откуда → куда».",
        "Покупки и продажи токенов за ETH через DEX-агрегаторы теперь свапы, а не отдельные получения и отправки; сделки Hyperliquid — сделки с PnL.",
      ],
      uk: [
        "На вкладці «Усе» огляду — один список транзакцій гаманців і переказів бірж, за часом.",
        "Перемикач «Усе / Гаманці / Біржі», фільтри за рахунком, мережею і типом; очікувані й невдалі перекази позначено.",
        "Перекази між своїми гаманцями та біржами показуються одним рядком «звідки → куди».",
        "Купівлі й продажі токенів за ETH через DEX-агрегатори тепер свопи, а не окремі отримання й відправлення; угоди Hyperliquid — угоди з PnL.",
      ],
      en: [
        "The overview's All tab shows wallet transactions and exchange transfers in one list, newest first.",
        "An All / Wallets / Exchanges switch and filters by account, network and type; pending and failed transfers are marked.",
        "Transfers between your own wallets and exchanges show as one \"from → to\" row.",
        "Tokens bought or sold for ETH through DEX aggregators show as swaps, not separate receives and sends; Hyperliquid fills show as trades with PnL.",
      ],
    },
  },
  {
    date: "2026-10-24",
    title: {
      ru: "Монеты на биржах открываются на бирже",
      uk: "Монети на біржах відкриваються на біржі",
      en: "Exchange coins open on their exchange",
    },
    items: {
      ru: ["Нажатие на монету, которая лежит на бирже, открывает её торговую страницу на этой бирже, для фьючерсного счёта — фьючерсы; строки кошельков ведут на страницу токена."],
      uk: ["Натискання на монету, яка лежить на біржі, відкриває її торгову сторінку на цій біржі, для ф'ючерсного рахунку — ф'ючерси; рядки гаманців ведуть на сторінку токена."],
      en: ["Tapping a coin held on an exchange opens its market there (futures for a futures account); wallet lines open the token page."],
    },
  },
  {
    date: "2026-10-24",
    title: {
      ru: "Перевод с кошелька на биржу больше не завышает капитал",
      uk: "Переказ із гаманця на біржу більше не завищує капітал",
      en: "Moving funds from a wallet to an exchange no longer inflates capital",
    },
    items: {
      ru: ["Когда на биржу приходит депозит, кошельки синхронизируются сразу, и деньги не считаются дважды несколько часов."],
      uk: ["Коли на біржу надходить депозит, гаманці синхронізуються одразу, і гроші не рахуються двічі кілька годин."],
      en: ["When a deposit reaches an exchange, your wallets sync right away, so the money is not counted twice for hours."],
    },
  },
  {
    date: "2026-10-23",
    title: {
      ru: "Капитал в шапке на любой странице",
      uk: "Капітал у шапці на будь-якій сторінці",
      en: "Capital in the header on every page",
    },
    items: {
      ru: ["Справа вверху — общий капитал, его изменение за 24 ч и PnL открытых позиций; нажатие открывает обзор."],
      uk: ["Праворуч угорі — загальний капітал, його зміна за 24 год і PnL відкритих позицій; натискання відкриває огляд."],
      en: ["Top right shows your total capital, its 24h change and the PnL of open positions; tap it to open the overview."],
    },
  },
  {
    date: "2026-10-23",
    title: {
      ru: "Новые уведомления видно на сайте",
      uk: "Нові сповіщення видно на сайті",
      en: "New alerts are visible on the site",
    },
    items: {
      ru: [
        "Красная точка у «Алертов» в меню (на телефоне — у «Ещё»), пока сработавшее уведомление не просмотрено.",
        "Журнал уведомлений крупнее, сгруппирован по дням, новые отмечены; триггеры — компактными карточками.",
      ],
      uk: [
        "Червона крапка біля «Алертів» у меню (на телефоні — біля «Ще»), доки спрацьоване сповіщення не переглянуто.",
        "Журнал сповіщень більший, згрупований за днями, нові позначено; тригери — компактними картками.",
      ],
      en: [
        "A red dot next to Alerts in the menu (More on phones) until a fired alert has been seen.",
        "The notification log is larger, grouped by day with new alerts marked; triggers are compact cards.",
      ],
    },
  },
  {
    date: "2026-10-23",
    title: {
      ru: "Честный результат в лидерах роста и падения",
      uk: "Чесний результат у лідерах зростання та падіння",
      en: "Honest results in top gainers and losers",
    },
    items: {
      ru: [
        "Доллары за 24 ч учитывают покупки и продажи внутри суток, а не только текущий размер позиции.",
        "Процент — ваша доходность по позиции: для монеты, купленной сегодня, он считается от покупки, рядом видно, за сколько часов.",
      ],
      uk: [
        "Долари за 24 год враховують купівлі та продажі всередині доби, а не лише поточний розмір позиції.",
        "Відсоток — ваша дохідність за позицією: для монети, купленої сьогодні, він рахується від купівлі, поруч видно, за скільки годин.",
      ],
      en: [
        "The 24h dollar change now accounts for buys and sells during the day, not just the current position size.",
        "The percentage is your own return on the position: for a coin bought today it counts from the purchase, with the hours shown next to it.",
      ],
    },
  },
  {
    date: "2026-10-23",
    title: {
      ru: "Мобильное меню и точные цены",
      uk: "Мобільне меню та точні ціни",
      en: "Mobile menu and accurate prices",
    },
    items: {
      ru: [
        "Новое меню «Ещё» на телефоне: закруглённая панель с анимацией. Внизу снова «Кошельки».",
        "Детали позиции плавно раскрываются и сворачиваются.",
        "Исправлены скачки капитала кошельков: цены токенов сверяются с CoinGecko, ошибочные точки в истории исправлены.",
      ],
      uk: [
        "Нове меню «Ще» на телефоні: заокруглена панель з анімацією. Унизу знову «Гаманці».",
        "Деталі позиції плавно розкриваються та згортаються.",
        "Виправлено стрибки капіталу гаманців: ціни токенів звіряються з CoinGecko, помилкові точки в історії виправлено.",
      ],
      en: [
        "New “More” menu on phones: a rounded animated sheet. “Wallets” is back in the bottom bar.",
        "Position details unfold and fold smoothly.",
        "Fixed jumps in wallet capital: token prices are now cross-checked with CoinGecko and wrong history points are corrected.",
      ],
    },
  },
  {
    date: "2026-10-22",
    title: {
      ru: "Обновлённый дашборд",
      uk: "Оновлений дашборд",
      en: "Redesigned dashboard",
    },
    items: {
      ru: [
        "Блок капитала компактнее. Одна кнопка обновления обновляет выбранную вкладку: всё, кошельки или биржи.",
        "Во вкладке «Всё» появились лидеры роста и падения сразу по кошелькам и биржам.",
        "В длинном списке токенов показаны первые 10 строк, остальные по кнопке «Показать все». Плавающая кнопка быстро ведёт к нужному разделу.",
        "Спам-токены идут в конце списка с пометкой «Спам». Остатки известных монет (например, USDC) спамом не считаются.",
        "Синхронизация идёт в фоне: во время обновления можно переходить на другие страницы.",
      ],
      uk: [
        "Блок капіталу компактніший. Одна кнопка оновлення оновлює вибрану вкладку: все, гаманці або біржі.",
        "У вкладці «Все» з’явилися лідери зростання та падіння одразу по гаманцях і біржах.",
        "У довгому списку токенів показано перші 10 рядків, решта за кнопкою «Показати все». Плаваюча кнопка швидко веде до потрібного розділу.",
        "Спам-токени йдуть наприкінці списку з позначкою «Спам». Залишки відомих монет (наприклад, USDC) спамом не вважаються.",
        "Синхронізація йде у фоні: під час оновлення можна переходити на інші сторінки.",
      ],
      en: [
        "A more compact capital block. One refresh button updates the selected tab: All, Wallets or Exchanges.",
        "The All tab now shows top gainers and losers across wallets and exchanges together.",
        "Long token lists show the first 10 rows, the rest behind “Show all”. A floating button jumps to the section you need.",
        "Spam tokens go to the end of the list with a “Spam” badge. Balances of well-known coins (such as USDC) are no longer treated as spam.",
        "Syncing runs in the background: you can open other pages while it works.",
      ],
    },
  },
  {
    date: "2026-10-22",
    title: {
      ru: "Депозиты и выводы бирж, компактные страницы",
      uk: "Депозити та виводи бірж, компактні сторінки",
      en: "Exchange deposits and withdrawals, compact pages",
    },
    items: {
      ru: [
        "Появилась история депозитов и выводов бирж: Binance, Bybit, OKX, Hyperliquid.",
        "Страницы кошельков и бирж стали компактнее. Описание спрятано за значком «i», кнопка добавления справа от заголовка.",
        "На компьютере крупнее шрифты, блоки и логотипы бирж. Отдельный кошелёк обновляется в фоне.",
        "Позиции на телефоне: карточки компактнее (около трёх на экран), фильтры собраны в одну панель со сбросом.",
      ],
      uk: [
        "З’явилася історія депозитів та виводів бірж: Binance, Bybit, OKX, Hyperliquid.",
        "Сторінки гаманців і бірж стали компактнішими. Опис сховано за значком «i», кнопка додавання праворуч від заголовка.",
        "На комп’ютері більші шрифти, блоки та логотипи бірж. Окремий гаманець оновлюється у фоні.",
        "Позиції на телефоні: картки компактніші (близько трьох на екран), фільтри зібрано в одну панель зі скиданням.",
      ],
      en: [
        "Added deposit and withdrawal history for exchanges: Binance, Bybit, OKX, Hyperliquid.",
        "Wallets and Exchanges pages are more compact. The description sits behind an “i” icon, the add button is next to the title.",
        "Larger type, blocks and exchange logos on desktop. A single wallet refreshes in the background.",
        "Positions on phones: denser cards (about three per screen), filters in one panel with a reset button.",
      ],
    },
  },
  {
    date: "2026-10-22",
    title: {
      ru: "Ценовые оповещения в реальном времени",
      uk: "Цінові сповіщення в реальному часі",
      en: "Real-time price alerts",
    },
    items: {
      ru: [
        "Оповещения проверяются на сервере постоянно: цены Binance и Gate обновляются каждые 20 секунд.",
        "Порог можно задать от 0,1%, период — от 1 минуты.",
      ],
      uk: [
        "Сповіщення перевіряються на сервері постійно: ціни Binance і Gate оновлюються кожні 20 секунд.",
        "Поріг можна задати від 0,1%, період — від 1 хвилини.",
      ],
      en: [
        "Alerts are checked on the server all the time: Binance and Gate prices refresh every 20 seconds.",
        "The threshold can be as low as 0.1% and the period as short as 1 minute.",
      ],
    },
  },
  {
    date: "2026-10-21",
    title: {
      ru: "Криптолента: быстрее и надёжнее",
      uk: "Криптострічка: швидше та надійніше",
      en: "Crypto feed: faster and more reliable",
    },
    items: {
      ru: [
        "Новые посты появляются за несколько секунд, пока лента открыта. Если вы не на странице, она догоняет пропущенное сразу при открытии.",
        "Если долго ничего не делать на странице, обновление замедляется, а затем останавливается с кнопкой «Обновить».",
        "Картинки в постах ограничены по размеру и подгоняются под рамку. Шапка и фильтры компактнее, лента шире.",
        "Telegram-лента работает на собственном сервере и сама восстанавливается после сбоев.",
      ],
      uk: [
        "Нові пости з’являються за кілька секунд, поки стрічка відкрита. Якщо вас немає на сторінці, вона наздоганяє пропущене одразу при відкритті.",
        "Якщо довго нічого не робити на сторінці, оновлення сповільнюється, а потім зупиняється з кнопкою «Оновити».",
        "Картинки в постах обмежені за розміром і підганяються під рамку. Шапка й фільтри компактніші, стрічка ширша.",
        "Telegram-стрічка працює на власному сервері та сама відновлюється після збоїв.",
      ],
      en: [
        "New posts appear within seconds while the feed is open. If you were away, it catches up the moment you open it.",
        "If you leave the page idle, refreshing slows down and then stops with an “Update” button.",
        "Post pictures are size-limited and fit their frame. The header and filters are more compact and the feed is wider.",
        "The Telegram feed runs on our own server and recovers by itself after failures.",
      ],
    },
  },
  {
    date: "2026-10-20",
    title: {
      ru: "Биржи в приложении",
      uk: "Біржі в застосунку",
      en: "Exchanges in the app",
    },
    items: {
      ru: [
        "Подключение бирж Binance, Bybit, Gate, OKX и Hyperliquid, а также Aster (включая Shield Mode). Доступ открыт по списку.",
        "На обзоре монеты кошельков и бирж объединены в один список, с логотипами и изменением цены за сутки.",
        "Позиции одной монеты на разных биржах показываются рядом, с общим размером и общим нереализованным PnL. Логотипы монет подтягиваются надёжнее.",
        "Без зрителя данные бирж обновляются раз в 30 минут, при открытой странице — быстро.",
      ],
      uk: [
        "Підключення бірж Binance, Bybit, Gate, OKX і Hyperliquid, а також Aster (зокрема Shield Mode). Доступ відкрито за списком.",
        "На огляді монети гаманців і бірж об’єднано в один список, з логотипами та зміною ціни за добу.",
        "Позиції однієї монети на різних біржах показуються поруч, із загальним розміром і загальним нереалізованим PnL. Логотипи монет підтягуються надійніше.",
        "Без глядача дані бірж оновлюються раз на 30 хвилин, при відкритій сторінці — швидко.",
      ],
      en: [
        "Connect Binance, Bybit, Gate, OKX and Hyperliquid, plus Aster (including Shield Mode). Access is by invitation.",
        "The overview merges wallet and exchange coins into one list, with logos and 24-hour change.",
        "Positions in the same coin on different exchanges are shown side by side with a combined size and unrealized PnL. Coin logos load more reliably.",
        "With nobody watching, exchange data refreshes every 30 minutes; with the page open it is fast.",
      ],
    },
  },
  {
    date: "2026-10-09",
    title: {
      ru: "Позиции: PnL, funding и комиссии",
      uk: "Позиції: PnL, funding і комісії",
      en: "Positions: PnL, funding and fees",
    },
    items: {
      ru: [
        "У позиции видны вход, маркировка, безубыточность, расстояние до ликвидации и следующий funding.",
        "Реализованный PnL считается с учётом funding и комиссий. Появились статистика позиций, поиск и фильтры.",
        "Добавлены Gate, OKX, BingX, Bitget (Classic и Unified) и Aster.",
      ],
      uk: [
        "У позиції видно вхід, маркування, беззбитковість, відстань до ліквідації та наступний funding.",
        "Реалізований PnL рахується з урахуванням funding і комісій. З’явилися статистика позицій, пошук і фільтри.",
        "Додано Gate, OKX, BingX, Bitget (Classic та Unified) і Aster.",
      ],
      en: [
        "A position shows entry, mark, break-even, distance to liquidation and next funding.",
        "Realized PnL accounts for funding and fees. Added position statistics, search and filters.",
        "Added Gate, OKX, BingX, Bitget (Classic and Unified) and Aster.",
      ],
    },
  },
  {
    date: "2026-10-06",
    title: {
      ru: "Первые биржи: балансы и позиции",
      uk: "Перші біржі: баланси та позиції",
      en: "First exchanges: balances and positions",
    },
    items: {
      ru: [
        "Подключение биржевых аккаунтов только для чтения (ключи шифруются): балансы и открытые позиции.",
        "График капитала по кошелькам и биржам и фоновое обновление данных.",
      ],
      uk: [
        "Підключення біржових акаунтів лише для читання (ключі шифруються): баланси та відкриті позиції.",
        "Графік капіталу по гаманцях і біржах та фонове оновлення даних.",
      ],
      en: [
        "Connect exchange accounts in read-only mode (keys are encrypted): balances and open positions.",
        "A capital chart across wallets and exchanges, with background data refresh.",
      ],
    },
  },
  {
    date: "2026-10-03",
    title: {
      ru: "Вход через Google и Telegram",
      uk: "Вхід через Google і Telegram",
      en: "Sign in with Google and Telegram",
    },
    items: {
      ru: [
        "Можно входить через Google или Telegram, а Telegram — привязать к существующему аккаунту.",
        "Вход и уведомления через Telegram объединены в одно подключение.",
      ],
      uk: [
        "Можна входити через Google або Telegram, а Telegram — прив’язати до наявного акаунта.",
        "Вхід і сповіщення через Telegram об’єднано в одне підключення.",
      ],
      en: [
        "You can sign in with Google or Telegram, and link Telegram to an existing account.",
        "Telegram sign-in and notifications now use a single connection.",
      ],
    },
  },
  {
    date: "2026-10-02",
    title: {
      ru: "Малые остатки и альбомы в ленте",
      uk: "Малі залишки та альбоми в стрічці",
      en: "Small balances and feed albums",
    },
    items: {
      ru: [
        "Фильтр скрывает кошельки и токены с остатком меньше доллара.",
        "Фотоальбомы Telegram в ленте показываются одной каруселью.",
      ],
      uk: [
        "Фільтр ховає гаманці та токени із залишком менше долара.",
        "Фотоальбоми Telegram у стрічці показуються однією каруселлю.",
      ],
      en: [
        "A filter hides wallets and tokens with a balance under one dollar.",
        "Telegram photo albums appear in the feed as a single carousel.",
      ],
    },
  },
  {
    date: "2026-09-29",
    title: {
      ru: "Hyperliquid",
      uk: "Hyperliquid",
      en: "Hyperliquid",
    },
    items: {
      ru: ["Балансы и история транзакций кошельков Hyperliquid (HyperCore и HyperEVM)."],
      uk: ["Баланси та історія транзакцій гаманців Hyperliquid (HyperCore і HyperEVM)."],
      en: ["Balances and transaction history for Hyperliquid wallets (HyperCore and HyperEVM)."],
    },
  },
];
