import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  StreamableFile,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface WrappedResponse<T> {
  success: boolean;
  message: string;
  data: T;
}

@Injectable()
export class ResponseInterceptor<T> implements NestInterceptor<T, WrappedResponse<T> | StreamableFile> {
  intercept(context: ExecutionContext, next: CallHandler): Observable<WrappedResponse<T> | StreamableFile> {
    return next.handle().pipe(
      map((payload) => {
        if (payload instanceof StreamableFile) {
          return payload;
        }
        if (
          payload &&
          typeof payload === 'object' &&
          !Array.isArray(payload) &&
          typeof (payload as Record<string, unknown>).success === 'boolean' &&
          'data' in (payload as Record<string, unknown>)
        ) {
          const existing = payload as {
            success: boolean;
            message?: string;
            data: T;
          };
          return {
            success: existing.success,
            message: existing.message || 'Success',
            data: existing.data,
          };
        }
        return {
          success: true,
          message: 'Success',
          data: payload,
        };
      }),
    );
  }
}
