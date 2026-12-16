import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { AppRequest } from '../../common/interfaces/app-request.interface';
import { getAuditContext } from '../../common/utils/audit-context.util';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { WalletAuthChallengeDto } from './dto/wallet-auth-challenge.dto';
import { WalletLoginDto } from './dto/wallet-login.dto';
import { WalletAuthService } from './wallet-auth.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly walletAuthService: WalletAuthService,
  ) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Register a new user',
    description:
      'Email/password registration. Wallet-based authentication is available through /auth/wallet/challenge and /auth/wallet/login.',
  })
  @ApiCreatedResponse({ description: 'User registered' })
  @ApiConflictResponse({ description: 'Email is already registered' })
  async register(@Body() dto: RegisterDto, @Req() req: AppRequest) {
    return this.authService.register(dto, getAuditContext(req));
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate with email and password' })
  @ApiOkResponse({ description: 'Access token and user profile' })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials' })
  async login(@Body() dto: LoginDto, @Req() req: AppRequest) {
    return this.authService.login(dto, getAuditContext(req));
  }

  @Public()
  @Post('wallet/challenge')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a wallet authentication challenge',
    description:
      'Generates a single-use, expiring challenge message bound to the Stellar address and network. Sign the UTF-8 message locally with the wallet private key using SEP-53.',
  })
  @ApiCreatedResponse({ description: 'Wallet authentication challenge and expiry' })
  @ApiBadRequestResponse({ description: 'Invalid Stellar public key' })
  async walletChallenge(@Body() dto: WalletAuthChallengeDto) {
    return this.walletAuthService.createChallenge(dto);
  }

  @Public()
  @Post('wallet/login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Authenticate with a Stellar wallet',
    description:
      'Verifies the SEP-53 signature over the challenge. Logs into the linked user for an existing wallet (marking it verified if needed), or creates a wallet-only account with a verified wallet on first successful login.',
  })
  @ApiOkResponse({ description: 'Access token, user profile and verified wallet' })
  @ApiBadRequestResponse({ description: 'Invalid, expired, or already-used challenge/signature' })
  @ApiForbiddenResponse({ description: 'Linked account is not active' })
  async walletLogin(@Body() dto: WalletLoginDto, @Req() req: AppRequest) {
    return this.walletAuthService.login(dto, getAuditContext(req));
  }
}
