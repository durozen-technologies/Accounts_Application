
import {
  Injectable,
  Logger,
} from '@nestjs/common';

import {
  Cron,
  CronExpression,
} from '@nestjs/schedule';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { FinancialYear } from '../company/entities/financial-year.entity';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';

import { User } from '../users/entities/user.entity';
import { Role } from '../../shared/enums/role.enum';
import { UserStatus } from '../../shared/enums/user-status.enum';

import { FinancialYearsService } from './financial-years.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class FinancialYearScheduler {
  private readonly logger = new Logger(
    FinancialYearScheduler.name,
  );

  private isRunning = false;

  constructor(
    @InjectRepository(FinancialYear)
    private readonly fyRepository: Repository<FinancialYear>,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    private readonly financialYearsService: FinancialYearsService,

    private readonly auditService: AuditService,
  ) {}

  // GET CURRENT DATE IN INDIA
  private getTodayInIndia(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  // FIND ACTIVE CEO ACCOUNT
  private async getActiveCeo(): Promise<User | null> {
    return this.userRepository.findOne({
      where: {
        role: Role.CEO,
        status: UserStatus.ACTIVE,
      },
      order: {
        created_at: 'ASC',
      },
    });
  }

  // GET NEXT FINANCIAL YEAR NAME
  private getNextYearName(
    currentYear: FinancialYear,
  ): string {
    const nextStartYear =
      new Date(
        `${String(currentYear.end_date).slice(0, 10)}T00:00:00.000Z`,
      ).getUTCFullYear();

    const nextEndYear = nextStartYear + 1;

    return `${nextStartYear}-${String(nextEndYear).slice(-2)}`;
  }

  // DAILY FINANCIAL YEAR CHECK
@Cron('0 5 0 * * *', {
  timeZone: 'Asia/Kolkata',
})
  async processFinancialYears(): Promise<void> {
    if (this.isRunning) {
      this.logger.warn(
        'Financial year scheduler is already running. Skipping this execution.',
      );
      return;
    }

    this.isRunning = true;

    try {
      await this.runFinancialYearChecks();
    } catch (error) {
      this.logger.error(
        'Financial year scheduler failed.',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }

  // MAIN SCHEDULER PROCESS
  private async runFinancialYearChecks(): Promise<void> {
    const today = this.getTodayInIndia();

    this.logger.log(
      `Financial year scheduler started. Date: ${today}`,
    );

    const activeYear = await this.fyRepository.findOne({
      where: {
        status: FinancialYearStatus.ACTIVE,
      },
    });

    if (!activeYear) {
      this.logger.warn(
        'No active financial year found. No automatic changes performed.',
      );
      return;
    }

    const endDate = String(activeYear.end_date).slice(0, 10);

    // PRE-CREATE NEXT FINANCIAL YEAR 30 DAYS BEFORE YEAR END
    const preCreationDate = new Date(
      `${endDate}T00:00:00.000Z`,
    );

    preCreationDate.setUTCDate(
      preCreationDate.getUTCDate() - 30,
    );

    const preCreationDateString = preCreationDate
      .toISOString()
      .slice(0, 10);

    if (today >= preCreationDateString && today <= endDate) {
      const nextYearName = this.getNextYearName(activeYear);

      const nextYear =
        await this.financialYearsService.ensureNextFinancialYear(
          activeYear.id,
          nextYearName,
        );

      this.logger.log(
        `Next financial year checked: ${nextYear.name} (${nextYear.status}).`,
      );
    }

    // AUTOMATIC CLOSING IS DISABLED BY DEFAULT
    const automaticClosingEnabled =
      process.env.ENABLE_AUTOMATIC_FY_CLOSING === 'true';

    if (!automaticClosingEnabled) {
      this.logger.log(
        'Automatic financial year closing is disabled. Manual verification is required.',
      );
      return;
    }

    // CLOSING IS ONLY ELIGIBLE AFTER THE YEAR-END DATE
    if (today <= endDate) {
      return;
    }

    const ceo = await this.getActiveCeo();

    if (!ceo) {
      this.logger.error(
        'No active CEO account found. Automatic financial year closing was skipped.',
      );

      await this.auditService.log({
        user_id: null,
        action: 'FINANCIAL_YEAR_AUTO_CLOSE_FAILED',
        entity_type: 'FINANCIAL_YEAR',
        entity_id: activeYear.id,
        old_values: null,
        new_values: {
          reason: 'No active CEO account found.',
          date: today,
        },
        ip_address: null,
      });

      return;
    }

    try {
      const closedYear =
        await this.financialYearsService.closeFinancialYear(
          activeYear.id,
          ceo.id,
        );

      this.logger.log(
        `Financial year ${closedYear.name} closed successfully by scheduled process.`,
      );

      await this.auditService.log({
        user_id: null,
        action: 'FINANCIAL_YEAR_AUTO_CLOSE_COMPLETED',
        entity_type: 'FINANCIAL_YEAR',
        entity_id: closedYear.id,
        old_values: null,
        new_values: {
          message: 'Financial year closed by scheduled process.',
          date: today,
          creator_user_id: ceo.id,
        },
        ip_address: null,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : String(error);

      this.logger.error(
        `Automatic closing skipped for ${activeYear.name}: ${message}`,
      );

      await this.auditService.log({
        user_id: null,
        action: 'FINANCIAL_YEAR_AUTO_CLOSE_FAILED',
        entity_type: 'FINANCIAL_YEAR',
        entity_id: activeYear.id,
        old_values: null,
        new_values: {
          reason: message,
          date: today,
        },
        ip_address: null,
      });
    }
  }
}
