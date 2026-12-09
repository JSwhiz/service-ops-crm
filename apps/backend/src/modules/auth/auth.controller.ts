import {
  Body,
  Controller,
  Get,
  Header,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { AVATAR_SIZE_LIMIT } from '../../common/images/avatar-image';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import { AuthService } from './auth.service';
import { AuthResponseDto } from './dto/auth-response.dto';
import { LoginDto } from './dto/login.dto';
import { MeResponseDto } from './dto/me-response.dto';
import { AuthRateLimitGuard } from './guards/auth-rate-limit.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthRequestMeta } from './types/auth-request-meta.type';
import {
  clearAuthCookies,
  getCookieValue,
  setAuthCookies,
} from './utils/auth-cookie.util';
import { REFRESH_TOKEN_COOKIE } from './constants/auth.constants';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  @UseGuards(AuthRateLimitGuard)
  @Post('login')
  async login(
    @Body() payload: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponseDto> {
    const issuedSession = await this.authService.login(
      payload,
      this.getRequestMeta(request),
    );

    await this.authService.assertIssuedSessionCurrent(issuedSession);
    setAuthCookies(response, this.configService, issuedSession);

    return {
      user: issuedSession.user,
    };
  }

  @UseGuards(AuthRateLimitGuard)
  @Post('refresh')
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponseDto> {
    const refreshToken = getCookieValue(
      request.headers.cookie,
      REFRESH_TOKEN_COOKIE,
    );

    if (!refreshToken) {
      clearAuthCookies(response, this.configService);
      throw new UnauthorizedException('Missing refresh token');
    }

    try {
      const issuedSession = await this.authService.refresh(
        refreshToken,
        this.getRequestMeta(request),
      );

      await this.authService.assertIssuedSessionCurrent(issuedSession);
      setAuthCookies(response, this.configService, issuedSession);

      return {
        user: issuedSession.user,
      };
    } catch (error) {
      clearAuthCookies(response, this.configService);
      throw error;
    }
  }

  @Post('logout')
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ success: true }> {
    const refreshToken = getCookieValue(
      request.headers.cookie,
      REFRESH_TOKEN_COOKIE,
    );

    await this.authService.logout(refreshToken ?? undefined);
    clearAuthCookies(response, this.configService);

    return { success: true };
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  async me(
    @CurrentUser() user: { id: string },
    @Query('confirmLogin') confirmLogin?: string,
  ): Promise<MeResponseDto> {
    return this.authService.getMe(user.id, confirmLogin === '1');
  }

  @UseGuards(JwtAuthGuard)
  @Get('me/avatar')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  getProfileAvatar(@CurrentUser() user: { id: string }) {
    return this.authService.getProfileAvatar(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Post('me/avatar')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: AVATAR_SIZE_LIMIT } }))
  setProfileAvatar(@CurrentUser() user: { id: string }, @UploadedFile() file?: { buffer: Buffer }) {
    return this.authService.setProfileAvatar(user.id, file);
  }

  private getRequestMeta(request: Request): AuthRequestMeta {
    const rawUserAgent = request.headers['user-agent'];

    return {
      userAgent: Array.isArray(rawUserAgent)
        ? rawUserAgent[0]
        : rawUserAgent,
      ipAddress: request.ip || request.socket.remoteAddress || undefined,
    };
  }
}
