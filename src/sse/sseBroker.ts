import { nanoid } from 'nanoid';

import type { SSERedisEvent } from '../models/sse.ts';
import type { TUserRole } from '../models/user.ts';
import type { FastifyReply } from 'fastify';

export type SSEClient = {
  reply: FastifyReply;
  role: TUserRole;
  userId: number;
};

class SSEBroker {
  // Соединения храним множеством, а не по userId: у одного пользователя может быть
  // несколько вкладок/устройств одновременно, и каждое соединение должно получать события.
  // Удаление идёт по ссылке на объект клиента, поэтому закрытие одной вкладки
  // не затрагивает соединения других вкладок того же пользователя.
  private groups = new Map<number, Set<SSEClient>>();

  add(companyId: number, client: SSEClient) {
    let clients = this.groups.get(companyId);
    if (!clients) {
      clients = new Set();
      this.groups.set(companyId, clients);
    }
    clients.add(client);
  }

  remove(companyId: number, client: SSEClient) {
    const clients = this.groups.get(companyId);
    if (!clients) return;

    clients.delete(client);

    if (clients.size === 0) {
      this.groups.delete(companyId);
    }
  }

  broadcast({ companyId, event, roles, excludeUserId }: SSERedisEvent) {
    const clients = this.groups.get(companyId);
    if (!clients) return;
    // Формируем сообщение по спецификации SSE:
    // 1. Указываем ID события для контроля сессии и переподключений
    // 2. Указываем тип события в поле event (вместо того чтобы прятать его внутрь JSON)
    // 3. Сериализуем только payload в поле data
    const dataLines = [
      `id: ${nanoid()}`,
      `event: ${event.type}`,
      `data: ${JSON.stringify(event.payload)}`,
    ];

    const message = dataLines.join('\n') + '\n\n';

    for (const client of clients) {
      // skip initiator of the Event
      if (excludeUserId && client.userId === excludeUserId) continue;
      if (roles && !roles.includes(client.role)) continue;

      const ok = client.reply.raw.write(message);
      if (!ok) {
        client.reply.raw.once('drain', () => {});
      }
    }
  }

  ping() {
    for (const [companyId, clients] of this.groups) {
      // удаление текущего элемента Set во время for...of безопасно
      for (const client of clients) {
        const res = client.reply.raw;
        if (res.destroyed || res.writableEnded) {
          clients.delete(client);
          continue;
        }

        try {
          res.write(': ping\n\n');
        } catch {
          clients.delete(client);
        }
      }

      if (clients.size === 0) {
        this.groups.delete(companyId);
      }
    }
  }
}

export const sseBroker = new SSEBroker();
