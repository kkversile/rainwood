import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request & { correlationId?: string }>();
    const response = ctx.getResponse<Response>();
    const transientDatabaseFailure = this.isTransientDatabaseFailure(exception);
    const status = exception instanceof HttpException ? exception.getStatus() : transientDatabaseFailure ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.INTERNAL_SERVER_ERROR;
    const body = exception instanceof HttpException ? exception.getResponse() : undefined;
    const message = typeof body === 'string' ? body : (body as { message?: string | string[] } | undefined)?.message;
    if (!(exception instanceof HttpException)) {
      const detail = exception instanceof Error ? exception.stack ?? exception.message : String(exception);
      this.logger.error(`[${request.correlationId ?? 'no-correlation-id'}] ${request.method} ${request.originalUrl} failed${transientDatabaseFailure ? ' due to a transient database capacity issue' : ''}`, detail);
    }
    if (transientDatabaseFailure) response.setHeader('Retry-After', '1');
    response.status(status).json({
      statusCode: status,
      error: status >= 500 ? 'Internal Server Error' : 'Request Error',
      message: message ?? (transientDatabaseFailure ? 'The server is busy. Please try again.' : status >= 500 ? 'An unexpected error occurred' : 'Request failed'),
      path: request.originalUrl,
      correlationId: request.correlationId,
      timestamp: new Date().toISOString(),
    });
  }

  private isTransientDatabaseFailure(exception: unknown) {
    if (!exception || typeof exception !== 'object') return false;
    const error = exception as { code?: unknown; message?: unknown; meta?: unknown };
    const code = String(error.code ?? '');
    const message = String(error.message ?? '').toLowerCase();
    return ['P2024', 'P2028', 'P2034'].includes(code)
      || message.includes('timed out fetching a new connection')
      || message.includes('transaction already closed')
      || message.includes('transaction failed due to a write conflict');
  }
}
