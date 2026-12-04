import { describe, expect, it } from 'vitest';
import { StreamableFile } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { ResponseInterceptor } from './response.interceptor';

describe('ResponseInterceptor', () => {
  const interceptor = new ResponseInterceptor();
  const context = {} as any;

  it('wraps raw controller payloads once', async () => {
    const result = await lastValueFrom(
      interceptor.intercept(context, { handle: () => of([{ id: 'v1' }]) }),
    );
    expect(result).toEqual({
      success: true,
      message: 'Success',
      data: [{ id: 'v1' }],
    });
  });

  it('does not double-wrap controllers already returning { success, data }', async () => {
    const result = await lastValueFrom(
      interceptor.intercept(context, {
        handle: () =>
          of({
            success: true,
            message: 'Vendors fetched',
            data: [{ id: 'v1' }],
          }),
      }),
    );
    expect(result).toEqual({
      success: true,
      message: 'Vendors fetched',
      data: [{ id: 'v1' }],
    });
  });

  it('passes StreamableFile responses through unwrapped', async () => {
    const stream = new StreamableFile(Buffer.from('pdf-bytes'));
    const result = await lastValueFrom(
      interceptor.intercept(context, { handle: () => of(stream) }),
    );
    expect(result).toBe(stream);
  });
});
