import { InternalServerErrorException } from '@nestjs/common';
import { Request } from 'express';

export function getClientIpAddress(request: Request): string {
  const address =
    request.ip || request.socket?.remoteAddress;

  if (!address) {
    throw new InternalServerErrorException(
      'Unable to determine client IP address',
    );
  }

  return address.replace(/^::ffff:/i, '');
}
