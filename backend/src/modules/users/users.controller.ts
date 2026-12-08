
import {
  Controller,
  Get,
  Post,
  Put,
  Param,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';

import { Request } from 'express';

import { UsersService } from './users.service';

import {
  CreateUserDto,
  UpdateUserDto,
} from './dto/create-user.dto';

import { ResetAccountantPasswordDto } from './dto/reset-accountant-password.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

import { Role } from '../../shared/enums/role.enum';
import { ReversalPage } from '../../shared/enums/reversal-page.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
  ) {}

  // Create accountant
  @Post()
  @Roles(Role.CEO)
  create(
    @Body() createUserDto: CreateUserDto,
    @CurrentUser() admin: { id: string },
    @Req() request: Request,
  ) {
    const ipAddress =
      request.ip || request.socket.remoteAddress || null;

    return this.usersService.create(
      createUserDto,
      admin.id,
      ipAddress,
    );
  }

  // Get all users
  @Get()
  @Roles(Role.CEO)
  findAll() {
    return this.usersService.findAll();
  }

  // Get user by ID
  @Get(':id')
  @Roles(Role.CEO)
  findOne(
    @Param('id') id: string,
  ) {
    return this.usersService.findById(id);
  }

  // Update user
  @Put(':id')
  @Roles(Role.CEO)
  update(
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
    @CurrentUser() admin: { id: string },
    @Req() request: Request,
  ) {
    const ipAddress =
      request.ip || request.socket.remoteAddress || null;

    return this.usersService.update(
      id,
      updateUserDto,
      admin.id,
      ipAddress,
    );
  }

  // Deactivate accountant
  @Put(':id/deactivate')
  @Roles(Role.CEO)
  deactivate(
    @Param('id') id: string,
    @CurrentUser() admin: { id: string },
    @Req() request: Request,
  ) {
    const ipAddress =
      request.ip || request.socket.remoteAddress || null;

    return this.usersService.deactivate(
      id,
      admin.id,
      ipAddress,
    );
  }

  // Reactivate accountant
  @Put(':id/reactivate')
  @Roles(Role.CEO)
  reactivate(
    @Param('id') id: string,
    @CurrentUser() admin: { id: string },
    @Req() request: Request,
  ) {
    const ipAddress =
      request.ip || request.socket.remoteAddress || null;

    return this.usersService.reactivate(
      id,
      admin.id,
      ipAddress,
    );
  }

  // Reset accountant password
  @Post(':id/reset-password')
  @Roles(Role.CEO)
  resetAccountantPassword(
    @Param('id') id: string,
    @Body() resetPasswordDto: ResetAccountantPasswordDto,
    @CurrentUser() admin: { id: string },
    @Req() request: Request,
  ) {
    const ipAddress =
      request.ip || request.socket.remoteAddress || null;

    return this.usersService.resetAccountantPassword(
      id,
      resetPasswordDto.newPassword,
      admin.id,
      ipAddress,
    );
  }

  @Put(':id/reversal-page-permissions')
  @Roles(Role.CEO)
  updateReversalPagePermissions(
    @Param('id') id: string,
    @Body('reversal_page_permissions')
    permissions: Record<ReversalPage, boolean>,
    @CurrentUser() admin: { id: string; name: string; role: Role },
    @Req() request: Request,
  ) {
    const ipAddress =
      request.ip || request.socket.remoteAddress || undefined;

    return this.usersService.updateReversalPagePermissions(
      id,
      permissions,
      admin.id,
      ipAddress,
      admin,
    );
  }
}
