import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole, UserStatus } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { AuditService } from '../audit/audit.service';
import { UserWithCredentials, UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const password = 'correct-horse-battery-staple';
  const passwordHash = bcrypt.hashSync(password, 4);

  const activeUser: UserWithCredentials = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'user@example.com',
    displayName: 'Test User',
    passwordHash,
    role: UserRole.USER,
    status: UserStatus.ACTIVE,
  };

  let usersService: { findByEmailForAuth: jest.Mock; create: jest.Mock };
  let jwtService: { signAsync: jest.Mock };
  let auditService: { record: jest.Mock };
  let configService: { getOrThrow: jest.Mock };
  let service: AuthService;

  beforeEach(() => {
    usersService = {
      findByEmailForAuth: jest.fn(),
      create: jest.fn(),
    };
    jwtService = { signAsync: jest.fn().mockResolvedValue('signed.jwt.token') };
    auditService = { record: jest.fn().mockResolvedValue(undefined) };
    configService = { getOrThrow: jest.fn().mockReturnValue('1h') };

    service = new AuthService(
      usersService as unknown as UsersService,
      jwtService as unknown as JwtService,
      auditService as unknown as AuditService,
      configService as unknown as ConfigService,
    );
  });

  it('rejects registration when the email already exists', async () => {
    usersService.findByEmailForAuth.mockResolvedValue(activeUser);

    await expect(service.register({ email: 'user@example.com', password })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(usersService.create).not.toHaveBeenCalled();
  });

  it('logs in an active user and records an audit event', async () => {
    usersService.findByEmailForAuth.mockResolvedValue(activeUser);

    const result = await service.login({ email: 'user@example.com', password });

    expect(result.accessToken).toBe('signed.jwt.token');
    expect(result.user.email).toBe('user@example.com');
    expect(jwtService.signAsync).toHaveBeenCalledWith({
      sub: activeUser.id,
      email: activeUser.email,
      role: activeUser.role,
    });
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ userId: activeUser.id, action: 'auth.login' }),
    );
  });

  it('rejects a wrong password and records a failed login audit event', async () => {
    usersService.findByEmailForAuth.mockResolvedValue(activeUser);

    await expect(
      service.login({ email: 'user@example.com', password: 'wrong-password-value' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwtService.signAsync).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ userId: activeUser.id, action: 'auth.login_failed' }),
    );
  });

  it('rejects password login for wallet-only accounts without a password hash', async () => {
    usersService.findByEmailForAuth.mockResolvedValue({
      ...activeUser,
      email: null,
      passwordHash: null,
    });

    await expect(service.login({ email: 'user@example.com', password })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(jwtService.signAsync).not.toHaveBeenCalled();
  });
});
