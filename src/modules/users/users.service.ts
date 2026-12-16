import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

export const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  displayName: true,
  role: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export const USER_CREDENTIAL_SELECT = {
  id: true,
  email: true,
  displayName: true,
  passwordHash: true,
  role: true,
  status: true,
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{ select: typeof PUBLIC_USER_SELECT }>;
export type UserWithCredentials = Prisma.UserGetPayload<{ select: typeof USER_CREDENTIAL_SELECT }>;

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  displayName?: string;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateUserInput): Promise<PublicUser> {
    return this.prisma.user.create({
      data: {
        email: input.email.trim().toLowerCase(),
        passwordHash: input.passwordHash,
        ...(input.displayName?.trim() ? { displayName: input.displayName.trim() } : {}),
      },
      select: PUBLIC_USER_SELECT,
    });
  }

  async findByEmailForAuth(email: string): Promise<UserWithCredentials | null> {
    return this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: USER_CREDENTIAL_SELECT,
    });
  }

  async findById(id: string): Promise<PublicUser | null> {
    return this.prisma.user.findUnique({
      where: { id },
      select: PUBLIC_USER_SELECT,
    });
  }
}
