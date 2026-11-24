
import {
  ExecutionContext,
  Injectable,
} from '@nestjs/common';

import {
  ThrottlerGuard,
  ThrottlerException,
} from '@nestjs/throttler';

@Injectable()
export class CustomThrottlerGuard extends ThrottlerGuard {
  protected async throwThrottlingException(
    context: ExecutionContext,
  ): Promise<void> {
    throw new ThrottlerException(
      'Too many login attempts. Please wait 60 seconds after trying again.',
    );
  }
}
