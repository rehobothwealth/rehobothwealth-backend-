import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Logger } from 'winston';
import { ApiErrorResponse } from '../interfaces/api-response.interface';
import { AppRequest } from '../interfaces/app-request.interface';

interface NormalizedError {
  statusCode: number;
  error: string;
  message: string | string[];
  details?: unknown;
}

@Injectable()
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<AppRequest>();

    const normalized = this.normalize(exception);
    const body: ApiErrorResponse = {
      success: false,
      statusCode: normalized.statusCode,
      error: normalized.error,
      message: normalized.message,
      ...(normalized.details !== undefined ? { details: normalized.details } : {}),
      timestamp: new Date().toISOString(),
      path: request.originalUrl,
      requestId: request.requestId ?? null,
    };

    const logMeta = {
      event: 'http_exception',
      method: request.method,
      path: request.originalUrl,
      statusCode: normalized.statusCode,
      requestId: request.requestId ?? null,
      userId: request.user?.id ?? null,
      error: normalized.error,
      message: normalized.message,
    };

    if (normalized.statusCode >= 500) {
      this.logger.error('http_exception', {
        ...logMeta,
        stack: exception instanceof Error ? exception.stack : undefined,
      });
    } else {
      this.logger.warn('http_exception', logMeta);
    }

    response.status(normalized.statusCode).json(body);
  }

  private normalize(exception: unknown): NormalizedError {
    if (exception instanceof HttpException) {
      return this.normalizeHttpException(exception);
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.normalizePrismaKnownError(exception);
    }

    if (exception instanceof Prisma.PrismaClientInitializationError) {
      return {
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Database is currently unavailable',
      };
    }

    return {
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Internal server error',
    };
  }

  private normalizeHttpException(exception: HttpException): NormalizedError {
    const statusCode = exception.getStatus();
    const exceptionResponse = exception.getResponse();

    if (typeof exceptionResponse === 'string') {
      return { statusCode, error: exception.name, message: exceptionResponse };
    }

    if (exceptionResponse && typeof exceptionResponse === 'object') {
      const record = exceptionResponse as Record<string, unknown>;
      const rawMessage = record.message;
      const message =
        typeof rawMessage === 'string' || Array.isArray(rawMessage)
          ? (rawMessage as string | string[])
          : exception.message;
      const error = typeof record.error === 'string' ? record.error : exception.name;
      const { message: _message, error: _error, statusCode: _statusCode, ...rest } = record;
      const details = Object.keys(rest).length > 0 ? rest : undefined;
      return { statusCode, error, message, details };
    }

    return { statusCode, error: exception.name, message: exception.message };
  }

  private normalizePrismaKnownError(
    exception: Prisma.PrismaClientKnownRequestError,
  ): NormalizedError {
    switch (exception.code) {
      case 'P2002':
        return {
          statusCode: 409,
          error: 'Conflict',
          message: 'A resource with these values already exists',
        };
      case 'P2025':
        return {
          statusCode: 404,
          error: 'Not Found',
          message: 'The requested resource was not found',
        };
      case 'P2003':
        return {
          statusCode: 400,
          error: 'Bad Request',
          message: 'Invalid reference to a related resource',
        };
      default:
        return {
          statusCode: 500,
          error: 'Internal Server Error',
          message: 'An unexpected database error occurred',
        };
    }
  }
}
