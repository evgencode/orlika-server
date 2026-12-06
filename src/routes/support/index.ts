import fs from 'node:fs/promises';

import {
  error400Response,
  error403Response,
  getIssues,
  rateLimitResponse,
  successResponse,
  validationErrorResponse,
} from '../../utils/response';
import { performImage } from '../../utils/upload';
import { getEmailT } from '../../i18n';
import { FALLBACK_LOCALE } from '../../i18n/consts.ts';
import { ALLOWED_IMAGE_TYPES } from '../../utils/conts.ts';
// import { AUDIT_EVENT } from '../../models/audit.ts';
import { handleError } from '../../utils/error';

import { SUPPORT_TOPICS } from './models.ts';
import { SupportSchema } from './schema.ts';

import type { SupportFields, SupportRequest, TopicType } from './models.ts';
import type { FastifyError, FastifyInstance } from 'fastify';

const getSupportMailText = ({ topic, email, phone, message, userId, companyId }: SupportFields) =>
  [
    // Письмо уходит команде поддержки — рендерим на языке-фолбэке проекта.
    `topic: ${getEmailT(FALLBACK_LOCALE)(`support.topic.${topic}`)}`,
    `userID: ${userId}`,
    `companyID: ${companyId}`,
    `email: ${email}`,
    `phone: ${phone || 'Empty'}`,
    `message: `,
    message,
  ].join('\n');

export function supportRoutes(fastify: FastifyInstance) {
  fastify.post<SupportRequest>(
    `/send`,
    {
      config: {
        rateLimit: {
          max: 5, // Не более 5 запросов
          timeWindow: '1 minute', // в минуту
          errorResponseBuilder: (_request, context) => rateLimitResponse(context.after),
        },
      },
    },
    async (request, reply) => {
      const currentUser = request.currentUser;
      if (!currentUser?.role) {
        return reply.status(403).send(error403Response());
      }

      const client = await fastify.pg.connect();
      const savedImageFiles: string[] = [];

      // Текущий этап обработки. Один catch на весь хендлер, а этапов здесь
      // четыре — разбор формы, запись в БД, обработка картинок и отправка
      // письма. Без этой метки любая из них писалась в лог как 'upload failed',
      // и сбой SMTP выглядел как проблема с загрузкой файла.
      let stage = 'support: multipart';

      try {
        const parts = request.parts();
        const fields = {
          topic: 'support',
          email: '',
          phone: '',
          message: '',
        } as SupportFields;
        const buffers: Buffer[] = [];
        for await (const part of parts) {
          if (part.type === 'file') {
            const mimetype = part.mimetype;
            if (mimetype && !ALLOWED_IMAGE_TYPES.includes(mimetype)) {
              return reply.code(400).send(error400Response({ code: 'error.file.mimetype' }));
            }
            buffers.push(await part.toBuffer());
          } else {
            // string fields
            const fieldName = part.fieldname;
            const value = String(part.value || '').trim();
            if (fieldName === 'topic') {
              fields.topic = (value as TopicType) || 'support';
            }
            if (fieldName === 'email') {
              fields.email = value.toLowerCase().trim();
            }
            if (fieldName === 'phone') {
              fields.phone = value;
            }
            if (fieldName === 'message') {
              fields.message = value;
            }
          }
        }

        if (!(SUPPORT_TOPICS as readonly string[]).includes(fields.topic)) {
          return reply.code(400).send(error400Response({ code: 'error.support.topicInvalid' }));
        }

        const validatedFields = SupportSchema.safeParse(fields);
        if (!validatedFields.success) {
          const issues = getIssues(validatedFields.error);
          return reply.status(400).send(validationErrorResponse({ issues, data: undefined }));
        }

        stage = 'support: db';
        await client.query('BEGIN');

        const topicResult = await client.query<{ id: number }>(
          'SELECT id FROM support_topic WHERE type = $1',
          [fields.topic],
        );

        const topicId = topicResult.rows[0]?.id;
        if (!topicId) {
          await client.query('ROLLBACK');
          return reply.code(400).send(error400Response({ code: 'error.support.topicInvalid' }));
        }

        const result = await client.query<{ id: number }>(
          `INSERT INTO support (company_id, user_id, topic_id, email, phone, message)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [
            currentUser.companyId,
            currentUser.id,
            topicId,
            fields.email,
            fields.phone || null,
            fields.message,
          ],
        );

        const id = result.rows[0].id;

        stage = 'support: image';
        const images = [];
        const attachments = [];
        for (const buffer of buffers) {
          const { dbFileName, fileName } = await performImage({
            buffer,
            companyId: currentUser.companyId,
            type: 'support-image',
          });
          savedImageFiles.push(fileName);
          images.push(dbFileName);
          attachments.push({ filename: dbFileName.split('/').at(-1), path: fileName });
        }

        stage = 'support: db';
        await client.query('UPDATE support SET images = $2 WHERE id = $1', [id, images]);

        const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || '';

        stage = 'support: sendMail';
        await fastify.nodemailer.sendMail({
          from: `Orlika App <${process.env.SMTP_USER}>`,
          to: SUPPORT_EMAIL,
          subject: 'Orlika support request',
          // Ответ поддержки уходит автору обращения, а не на служебный ящик.
          replyTo: fields.email,
          text: getSupportMailText({
            ...fields,
            userId: currentUser.id,
            companyId: currentUser.companyId,
          }),
          attachments,
        });

        stage = 'support: commit';
        await client.query('COMMIT');

        // Обращение содержит телефон и произвольный текст, а копия уходит
        // почтой наружу — с точки зрения ПДн это передача, и она должна
        // быть зафиксирована. Само содержимое в журнал не кладём.
        // request.audit({
        //   eventType: AUDIT_EVENT.SUPPORT_CREATED,
        //   targetType: 'support',
        //   targetId: id,
        //   affectedCount: 1,
        //   details: {
        //     topic: fields.topic,
        //     hasPhone: Boolean(fields.phone),
        //     imagesCount: images.length,
        //     sentTo: SUPPORT_EMAIL,
        //   },
        // });

        return reply.send(successResponse({ data: { result: true } }));
      } catch (err) {
        // ROLLBACK делает сам handleUploadError — повторный вызов здесь только
        // добавлял в лог warning 'there is no transaction in progress'.
        return await handleError({
          client,
          reply,
          error: err as FastifyError,
          context: stage,
          afterRollback: async () => {
            await Promise.allSettled(
              savedImageFiles.map(fileName => fs.rm(fileName, { force: true })),
            );
          },
        });
      } finally {
        client.release();
      }
    },
  );
}
