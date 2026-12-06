import { errorResponse } from '../response';

import type { FastifyError, FastifyReply } from 'fastify';
import type { PoolClient } from 'pg';

type HandleErrorPropsType = {
  reply: FastifyReply;
  client: PoolClient;
  error: FastifyError;
  afterRollback?: () => void | Promise<void>;
  context?: string;
};
export const handleError = async ({
  reply,
  client,
  error,
  afterRollback,
  context = 'upload',
}: HandleErrorPropsType) => {
  await client.query('ROLLBACK');
  await afterRollback?.();

  if (error.code === 'FST_REQ_FILE_TOO_LARGE') {
    const maxFileSize = process.env.STATIC_MAX_FILE_SIZE;
    return reply.status(413).send(
      errorResponse({
        httpCode: 413,
        code: 'error.file.maxSize',
        params: { max: Number(maxFileSize) },
      }),
    );
  }
  if (error.code === 'FST_FILES_LIMIT') {
    const maxFilesLimit = process.env.MAX_FILES_LIMIT;
    return reply.status(413).send(
      errorResponse({
        httpCode: 413,
        code: 'error.file.maxCount',
        params: { count: Number(maxFilesLimit) },
      }),
    );
  }
  reply.log.error(error, `${context} failed`);
  return reply.status(500).send(errorResponse());
};
