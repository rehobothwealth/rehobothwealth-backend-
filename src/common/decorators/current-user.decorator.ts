import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { AppRequest, AuthenticatedUser } from '../interfaces/app-request.interface';

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const request = context.switchToHttp().getRequest<AppRequest>();
    if (!request.user) {
      throw new UnauthorizedException('Authentication required');
    }
    return request.user;
  },
);
