# SSE на сервере: как это работает

Как сервер доставляет клиентам события в реальном времени
(Server-Sent Events) и зачем в этой схеме Redis.

## Коротко

1. Клиент открывает долгоживущее соединение `GET /api/events`.
2. Воркер, который принял соединение, регистрирует его в своём `sseBroker`
   (реестр соединений в памяти процесса).
3. Когда роут меняет данные, он **не пишет в соединения сам**, а публикует событие `APP_EVENT`
   в Redis-канал.
4. Каждый воркер подписан на `APP_EVENT`. Получив сообщение, он вызывает
   `sseBroker.broadcast()` и рассылает событие **своим** соединениям.

```
Клиент A: POST /api/...           Клиенты B, C, D: GET /api/events (SSE)
        │                                   ▲          ▲          ▲
        ▼                                   │          │          │
   воркер #2 ── запись в Postgres      воркер #1  воркер #2  воркер #3
        │                                   ▲          ▲          ▲
        └── redis.publish(APP_EVENT) ──► Redis ── рассылка всем подписчикам
```

## Зачем Redis

Сервер работает под PM2 в режиме кластера (`ecosystem.config.cjs`:
`exec_mode: 'cluster'`, `instances: 'max'`). Это несколько процессов Node,
у каждого своя память и свой `sseBroker`.

Запрос, который меняет данные, попадает в один воркер, а SSE-соединения
получателей распределены по всем воркерам. Если вызвать `broadcast()` прямо
из роута, событие получат только клиенты этого воркера, остальные — нет.
Redis Pub/Sub — общая шина между воркерами: событие публикуется один раз
и доходит до каждого процесса.

Плюсы такой схемы:

- доставка не зависит от того, в какой воркер попал запрос или соединение;
- `pm2 reload` (rolling restart при деплое) ничего не ломает: клиенты
  переподключаются к любому живому воркеру;
- при появлении второго сервера схема не меняется, оба подписываются на тот же Redis

## Файлы

| Файл | Назначение |
|---|---|
| `src/routes/sse/index.ts` | Роут `GET /events` (снаружи `/api/events`): открывает поток, регистрирует клиента в брокере |
| `src/sse/sseBroker.ts` | Реестр соединений процесса: `add`, `remove`, `broadcast`, `ping` |
| `src/sse/initRedisSubscriber.ts` | Подписка воркера на канал `APP_EVENT`, локализация статусов, вызов `broadcast` |
| `src/sse/startSSEHeartbeat.ts` | Пинг всех соединений раз в 20 секунд |
| `src/sse/utils.ts` | Имя канала: `APP_EVENT` |
| `src/models/sse.ts` | Типы событий `SSEEvent` и конверта `SSERedisEvent` |
| `src/routes/*/events.ts` | Фабрики событий для конкретных доменов (заказы, столы, товары…) |
| `src/plugins/vendors.ts` | Подключение `@fastify/redis` (`REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`) |
| `src/index.ts` | В `fastify.ready` запускает `initRedisSubscriber` и `startSSEHeartbeat` |
| `nginx-conf/api.conf.template` | Отдельный `location /api/events` без буферизации |

## Подключение клиента: `routes/sse/index.ts`

- Пользователь берётся из сессии (`request.currentUser`), поэтому клиент
  подключается с куками (`new EventSource(url, { withCredentials: true })`).
- Ответ пишется напрямую в `reply.raw.writeHead(...)` с заголовками:
  - `Content-Type: text/event-stream`
  - `Cache-Control: no-cache`
  - `Connection: keep-alive`
  - `X-Accel-Buffering: no` — чтобы nginx не буферизовал поток.
- CORS-заголовки выставляются **вручную**: `@fastify/cors` не обрабатывает ответ,
  записанный через `reply.raw`. При `credentials` нужен конкретный origin
  из `siteConfig().corsOrigins`, а не `*`.
- Сразу отправляется комментарий `: connected`.
- Клиент `{ reply, role, userId }` регистрируется: `sseBroker.add(companyId, client)`.
- На `request.raw.on('close')` клиент удаляется: `sseBroker.remove(companyId, client)`.

## sseBroker

Один экземпляр на процесс (`export const sseBroker = new SSEBroker()`).

### Структура

```ts
private groups = new Map<number, Set<SSEClient>>(); // companyId → соединения
```

- Группировка по `companyId`: событие одной компании никогда не уходит в другую.
- Внутри компании соединения лежат в `Set`, **без ключа `userId`**. У одного
  пользователя может быть несколько вкладок или устройств, и каждое соединение
  получает события.
- Удаление идёт по ссылке на объект клиента. Закрытие одной вкладки не трогает
  остальные соединения того же пользователя.
- Пустая группа компании удаляется из `groups`.

### `add(companyId, client)` / `remove(companyId, client)`

Добавляют соединение в `Set` компании и удаляют его оттуда.

### `broadcast({ companyId, event, roles, excludeUserId })`

1. Берёт соединения компании. Если их нет в этом воркере, ничего не делает.
2. Собирает сообщение по формату SSE:
   ```
   id: <nanoid>
   event: <event.type>
   data: <JSON payload>

   ```
   Тип события передаётся в поле `event:`, поэтому на клиенте подписка идёт через
   `eventSource.addEventListener('orderAdd', ...)`, а в `data` лежит только payload.
3. Для каждого соединения:
   - пропускает соединения инициатора (`client.userId === excludeUserId`), **все его вкладки**;
   - пропускает соединения, чья роль не входит в `roles` (если `roles` задан);
   - пишет сообщение через `client.reply.raw.write(message)`.

### `ping()`

Вызывается раз в 20 секунд из `startSSEHeartbeat`:

- соединения с `destroyed` или `writableEnded` удаляются;
- живым отправляется комментарий `: ping` (клиент его игнорирует). Это держит
  соединение открытым для nginx, прокси и мобильных сетей и находит «мёртвые»
  соединения, у которых не сработал `close`;
- если `write` бросил исключение, соединение удаляется.

## Подписчик Redis: `sse/initRedisSubscriber.ts`

- Создаёт отдельное соединение `fastify.redis.duplicate()`: соединение в режиме
  `subscribe` не может выполнять другие команды, поэтому основное соединение
  (`fastify.redis`) остаётся для `publish` и rate-limit.
- Подписывается на `APP_EVENT`.
- На каждое сообщение:
  1. разбирает JSON `SSERedisEvent`;
  2. определяет язык компании (`getCompanyLocale`) и переводит названия статусов
     в payload (`localizeStatuses`). Машинные коды статусов не меняются;
  3. вызывает `sseBroker.broadcast(...)`.
- Ошибки разбора пишутся в лог и не роняют процесс.
- На `onClose` подписчик закрывается (`subscriber.quit()`).

## Формат события

```ts
// src/models/sse.ts
export type SSERedisEvent = {
  companyId: number;          // кому: какой компании
  event: SSEEvent;            // { type, payload }
  roles?: TUserRole[];        // каким ролям; не задано — всем
  excludeUserId?: number;     // кого не уведомлять (обычно инициатор)
};
```

Пример фабрики (`routes/waiter/orders/events.ts`):

```ts
export function orderAddEvent(currentUser: TSessionPayload, order: OrderType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: { type: 'orderAdd', payload: order },
    roles: ['admin', 'waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}
```

Публикация в роуте, после успешной записи в БД:

```ts
await fastify.redis.publish(APP_EVENT, JSON.stringify(orderAddEvent(currentUser, order)));
```

## Как добавить новое событие

1. Добавить вариант в `SSEEvent` в `src/models/sse.ts`.
2. Добавить такой же вариант на фронте: `orlika-ui/src/app/components/sse/types.ts`.
3. Написать фабрику в `routes/<домен>/events.ts`: указать `roles` и,
   если нужно, `excludeUserId`.
4. В роуте после `COMMIT` вызвать `fastify.redis.publish(APP_EVENT, JSON.stringify(...))`.
   Публиковать до коммита нельзя: клиент может получить событие о данных,
   которые потом откатятся.
5. На фронте подписаться через `useSSEListener('<type>', payload => ...)`
   в одном из хуков `components/sse/hooks/*`.

## nginx

В `nginx-conf/api.conf.template` для `/api/events` отдельный `location`:

```nginx
proxy_http_version 1.1;
proxy_set_header Connection '';
proxy_buffering off;          # иначе события копятся в буфере и приходят пачками
proxy_cache off;
chunked_transfer_encoding off;
proxy_read_timeout 1h;        # соединение долгоживущее
proxy_send_timeout 1h;
gzip off;
```

## Что нужно при необходимости доработать / реализовать

- **Нет повторной доставки.** Redis Pub/Sub работает по принципу «отправил и
  забыл». `id:` у событий есть, но сервер не читает `Last-Event-ID` и не хранит
  историю. Если клиент был отключён (сеть, скрытая вкладка - фронт в этом случае
  сам закрывает соединение), пропущенные события не придут. Клиент должен заново
  загружать данные при переподключении или возвращении на вкладку.
  В данной реализации пока не требуется. 
- **Инициатор исключается целиком.** `excludeUserId` отсекает все соединения
  пользователя, включая другие его вкладки и устройства. Там изменение будет
  видно только после перезагрузки данных.
- **Медленные клиенты.** Если `write` вернул `false`, буфер сокета переполнен.
  Обработчик `drain` сейчас пустой, сообщения продолжают копиться в памяти.
