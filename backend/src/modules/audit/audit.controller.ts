
import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
  BadRequestException,
} from '@nestjs/common';

import { AuditService } from './audit.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

import { Role } from '../../shared/enums/role.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('audit')
export class AuditController {
  constructor(
    private readonly auditService: AuditService,
  ) {}

  // Validate positive integer query parameters.
  private parsePositiveInteger(
    value: string | undefined,
    defaultValue: number,
    fieldName: string,
  ): number {
    if (value === undefined) {
      return defaultValue;
    }

    const parsed = Number(value);

    if (
      !Number.isInteger(parsed) ||
      parsed < 1
    ) {
      throw new BadRequestException(
        `${fieldName} must be a positive integer`,
      );
    }

    return parsed;
  }

  // Validate YYYY-MM-DD dates.
  private parseDate(
    value: string | undefined,
    fieldName: string,
  ): Date | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException(
        `${fieldName} must use YYYY-MM-DD format`,
      );
    }

    const parsed = new Date(`${value}T00:00:00.000Z`);

    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    ) {
      throw new BadRequestException(
        `${fieldName} is not a valid date`,
      );
    }

    return parsed;
  }

  // GET /api/v1/audit
  // CEO can filter and paginate audit records.
  @Get()
  @Roles(Role.CEO)
  async findAll(
    @Query('action') action?: string,
    @Query('entityType') entityType?: string,
    @Query('userId') userId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedPage = this.parsePositiveInteger(
      page,
      1,
      'Page',
    );

    const parsedLimit = Math.min(
      this.parsePositiveInteger(limit, 20, 'Limit'),
      100,
    );

    const parsedStartDate = this.parseDate(
      startDate,
      'Start date',
    );

    const parsedEndDate = this.parseDate(
      endDate,
      'End date',
    );

    if (
      parsedStartDate &&
      parsedEndDate &&
      parsedStartDate.getTime() > parsedEndDate.getTime()
    ) {
      throw new BadRequestException(
        'Start date cannot be after end date',
      );
    }

    let endDateExclusive: Date | undefined;

    if (parsedEndDate) {
      endDateExclusive = new Date(
        parsedEndDate.getTime() + 24 * 60 * 60 * 1000,
      );
    }

    if (action !== undefined && !action.trim()) {
      throw new BadRequestException(
        'Action cannot be empty',
      );
    }

    if (entityType !== undefined && !entityType.trim()) {
      throw new BadRequestException(
        'Entity type cannot be empty',
      );
    }

    if (userId !== undefined && !userId.trim()) {
      throw new BadRequestException(
        'User ID cannot be empty',
      );
    }

    return this.auditService.findAll({
      action: action?.trim().toUpperCase(),
      entityType: entityType?.trim().toUpperCase(),
      userId: userId?.trim(),
      startDate: parsedStartDate,
      endDateExclusive,
      page: parsedPage,
      limit: parsedLimit,
    });
  }

  // GET /api/v1/audit/entity/USER/{uuid}
  // Retrieve history for a particular entity.
  @Get('entity/:entityType/:entityId')
  @Roles(Role.CEO)
  async findByEntity(
    @Param('entityType') entityType: string,
    @Param('entityId', ParseUUIDPipe) entityId: string,
  ) {
    if (!entityType.trim()) {
      throw new BadRequestException(
        'Entity type is required',
      );
    }

    return this.auditService.findByEntity(
      entityType.trim().toUpperCase(),
      entityId,
    );
  }
}
