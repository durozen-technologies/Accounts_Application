
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Employee } from '../employees/entities/employee.entity';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import { CreateSalaryAdvanceDto } from './dto/create-salary-advance.dto';
import {
  amountToCents,
  centsToNumber,
  EmployeeSalaryAdvanceResponse,
  toEmployeeSalaryAdvanceResponse,
} from './dto/salary-advance-response.dto';
import { EmployeeSalaryAdvance } from './entities/employee-salary-advance.entity';
import { SalaryAdvanceStatus } from './salary-advance-status.enum';
import { NotificationsService } from '../notifications/notifications.service';
import {
  AuditActorContext,
  AuditService,
} from '../audit/audit.service';

@Injectable()
export class SalaryAdvancesService {
  constructor(
    @InjectRepository(EmployeeSalaryAdvance)
    private readonly advanceRepository: Repository<EmployeeSalaryAdvance>,
    private readonly dataSource: DataSource,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  async create(
    dto: CreateSalaryAdvanceDto,
    userId: string,
    actor?: AuditActorContext,
  ): Promise<EmployeeSalaryAdvanceResponse> {
    const expectedFinalMonth = this.validateTerms(dto);

    if (typeof dto.employee_id !== 'string' || !isUUID(dto.employee_id)) {
      throw new BadRequestException('employee_id must be a valid UUID');
    }

    const savedId = await this.dataSource.transaction(async (manager) => {
      const employee = await manager.findOne(Employee, {
        where: { id: dto.employee_id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!employee) {
        throw new NotFoundException('Employee not found');
      }
      if (employee.status !== EmployeeStatus.ACTIVE) {
        throw new BadRequestException(
          'Salary advances can only be requested for active employees',
        );
      }

      const pendingAdvance = await manager.findOne(EmployeeSalaryAdvance, {
        where: {
          employee_id: employee.id,
          status: SalaryAdvanceStatus.PENDING_APPROVAL,
        },
      });
      if (pendingAdvance) {
        throw new ConflictException(
          'An active pending salary advance request already exists for this employee',
        );
      }

      const advance = manager.create(EmployeeSalaryAdvance, {
        employee_id: employee.id,
        advance_amount: centsToNumber(amountToCents(dto.advance_amount)),
        reason: dto.reason.trim(),
        request_date: new Date(`${dto.request_date}T00:00:00.000Z`),
        recovery_start_month: dto.recovery_start_month,
        monthly_recovery_amount: centsToNumber(
          amountToCents(dto.monthly_recovery_amount),
        ),
        number_of_instalments: dto.number_of_instalments,
        expected_final_recovery_month: expectedFinalMonth,
        recovered_amount: 0,
        outstanding_balance: centsToNumber(amountToCents(dto.advance_amount)),
        status: SalaryAdvanceStatus.PENDING_APPROVAL,
      });

      const saved = await manager.save(advance);
      await this.auditService.log(
        {
          user_id: userId,
          action: 'CREATE_SALARY_ADVANCE',
          entity_type: 'EMPLOYEE_PAYROLL',
          entity_id: saved.id,
          old_values: null,
          new_values: {
            employee_salary_advance_id: saved.id,
            employee_id: saved.employee_id,
            payroll_period: saved.recovery_start_month,
            payroll_reference_number: saved.id,
            request_date: saved.request_date,
            recovery_start_month: saved.recovery_start_month,
            expected_final_recovery_month:
              saved.expected_final_recovery_month,
            number_of_instalments: saved.number_of_instalments,
            status: saved.status,
            ...(actor?.name ? { user_name: actor.name } : {}),
            ...(actor?.role ? { user_role: actor.role } : {}),
            operation_result: 'SUCCESS',
          },
        },
        manager,
      );
      return saved.id;
    });

    const savedAdvance = await this.findById(savedId);

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Salary Advance Requested',
      message: `A salary advance request of ₹${savedAdvance.advance_amount} has been submitted.`,
      type: 'SALARY_ADVANCE_REQUESTED',
      module: 'payroll',
      related_record_id: savedAdvance.id,
      event_key: `salary-advance:${savedAdvance.id}:requested`,
    });

    return savedAdvance;
  }

  async findAll(): Promise<EmployeeSalaryAdvanceResponse[]> {
    const advances = await this.advanceRepository.find({
      relations: ['employee'],
      order: { request_date: 'DESC', created_at: 'DESC' },
    });

    return advances.map(toEmployeeSalaryAdvanceResponse);
  }

  async findById(id: string): Promise<EmployeeSalaryAdvanceResponse> {
    const advance = await this.findEntityById(id);
    return toEmployeeSalaryAdvanceResponse(advance);
  }

  async approve(
    id: string,
    userId: string,
    actor?: AuditActorContext,
  ): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(
      id,
      userId,
      (advance) => {
        this.requireStatus(advance, SalaryAdvanceStatus.PENDING_APPROVAL);
        advance.status = SalaryAdvanceStatus.APPROVED;
        advance.approved_by_id = userId;
        advance.approved_at = new Date();
      },
      'APPROVE_SALARY_ADVANCE',
      actor,
      {
        title: 'Salary Advance Approved',
        type: 'SALARY_ADVANCE_APPROVED',
        event: 'approved',
        message: (advance) =>
          `Salary advance of ₹${advance.advance_amount} has been approved.`,
      },
    );
  }

  async reject(
    id: string,
    userId: string,
    actor?: AuditActorContext,
  ): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(
      id,
      userId,
      (advance) => {
        this.requireStatus(advance, SalaryAdvanceStatus.PENDING_APPROVAL);
        advance.status = SalaryAdvanceStatus.REJECTED;
        advance.rejected_by_id = userId;
        advance.rejected_at = new Date();
      },
      'REJECT_SALARY_ADVANCE',
      actor,
      {
        title: 'Salary Advance Rejected',
        type: 'SALARY_ADVANCE_REJECTED',
        event: 'rejected',
        message: (advance) =>
          `Salary advance of ₹${advance.advance_amount} has been rejected.`,
      },
    );
  }

  async activate(
    id: string,
    userId: string,
    actor?: AuditActorContext,
  ): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(
      id,
      userId,
      (advance) => {
        this.requireStatus(advance, SalaryAdvanceStatus.APPROVED);
        advance.status = SalaryAdvanceStatus.ACTIVE;
      },
      'ACTIVATE_SALARY_ADVANCE',
      actor,
      {
        title: 'Salary Advance Activated',
        type: 'SALARY_ADVANCE_ACTIVATED',
        event: 'activated',
        message: (advance) =>
          `Salary advance of ₹${advance.advance_amount} is now active.`,
      },
    );
  }

  async cancel(
    id: string,
    userId: string,
    actor?: AuditActorContext,
  ): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(
      id,
      userId,
      (advance) => {
        if (
          advance.status !== SalaryAdvanceStatus.PENDING_APPROVAL &&
          advance.status !== SalaryAdvanceStatus.APPROVED
        ) {
          throw new ConflictException(
            `Cannot cancel a salary advance with status ${advance.status}`,
          );
        }

        advance.status = SalaryAdvanceStatus.CANCELLED;
      },
      'CANCEL_SALARY_ADVANCE',
      actor,
      {
        title: 'Salary Advance Cancelled',
        type: 'SALARY_ADVANCE_CANCELLED',
        event: 'cancelled',
        message: (advance) =>
          `Salary advance of ₹${advance.advance_amount} has been cancelled.`,
      },
    );
  }

  async complete(
    id: string,
    userId: string,
    actor?: AuditActorContext,
  ): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(
      id,
      userId,
      (advance) => {
        this.requireStatus(advance, SalaryAdvanceStatus.ACTIVE);

        if (amountToCents(advance.outstanding_balance, true) !== 0n) {
          throw new ConflictException(
            'A salary advance can be completed only when its outstanding balance is zero',
          );
        }

        advance.status = SalaryAdvanceStatus.COMPLETED;
      },
      'COMPLETE_SALARY_ADVANCE',
      actor,
      {
        title: 'Salary Advance Completed',
        type: 'SALARY_ADVANCE_COMPLETED',
        event: 'completed',
        message: (advance) =>
          `Salary advance of ₹${advance.advance_amount} has been fully recovered and completed.`,
      },
    );
  }

  private async transition(
    id: string,
    userId: string,
    change: (advance: EmployeeSalaryAdvance) => void,
    auditAction: string,
    actor: AuditActorContext | undefined,
    notification: {
      title: string;
      type: string;
      event: string;
      message: (advance: EmployeeSalaryAdvance) => string;
    },
  ): Promise<EmployeeSalaryAdvanceResponse> {
    const updatedAdvance = await this.dataSource.transaction(async (manager) => {
      const advance = await manager
        .createQueryBuilder(EmployeeSalaryAdvance, 'advance')
        .where('advance.id = :id', { id })
        .setLock('pessimistic_write', undefined, ['advance'])
        .getOne();

      if (!advance) {
        throw new NotFoundException('Salary advance not found');
      }

      const oldStatus = advance.status;
      advance.employee = await manager.findOne(Employee, {
        where: { id: advance.employee_id },
      });

      change(advance);

      const savedAdvance = await manager.save(advance);
      await this.auditService.log(
        {
          user_id: userId,
          action: auditAction,
          entity_type: 'EMPLOYEE_PAYROLL',
          entity_id: savedAdvance.id,
          old_values: { status: oldStatus },
          new_values: {
            employee_salary_advance_id: savedAdvance.id,
            employee_id: savedAdvance.employee_id,
            payroll_period: savedAdvance.recovery_start_month,
            payroll_reference_number: savedAdvance.id,
            status: savedAdvance.status,
            ...(actor?.name ? { user_name: actor.name } : {}),
            ...(actor?.role ? { user_role: actor.role } : {}),
            operation_result: 'SUCCESS',
          },
        },
        manager,
      );
      return toEmployeeSalaryAdvanceResponse(savedAdvance);
    });

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: notification.title,
    message: `Salary advance of ₹${updatedAdvance.advance_amount} has been ${notification.event}.`,
      type: notification.type,
      module: 'payroll',
      related_record_id: updatedAdvance.id,
      event_key: `salary-advance:${updatedAdvance.id}:${notification.event}`,
    });

    return updatedAdvance;
  }

  private async findEntityById(id: string): Promise<EmployeeSalaryAdvance> {
    const advance = await this.advanceRepository.findOne({
      where: { id },
      relations: ['employee'],
    });

    if (!advance) {
      throw new NotFoundException('Salary advance not found');
    }

    return advance;
  }

  private requireStatus(
    advance: EmployeeSalaryAdvance,
    expectedStatus: SalaryAdvanceStatus,
  ): void {
    if (advance.status !== expectedStatus) {
      throw new ConflictException(
        `Expected salary advance status ${expectedStatus}, received ${advance.status}`,
      );
    }
  }

  private validateTerms(dto: CreateSalaryAdvanceDto): string {
    if (typeof dto.reason !== 'string') {
      throw new BadRequestException('reason is required');
    }

    const reason = dto.reason.trim();

    if (reason.length < 5 || reason.length > 500) {
      throw new BadRequestException(
        'reason must be between 5 and 500 characters',
      );
    }

    if (!isValidDateOnly(dto.request_date)) {
      throw new BadRequestException(
        'request_date must use a valid YYYY-MM-DD date',
      );
    }

    if (dto.request_date > getBusinessDate()) {
      throw new BadRequestException('request_date cannot be in the future');
    }
    const advanceCents = amountToCents(dto.advance_amount);
    const monthlyCents = amountToCents(dto.monthly_recovery_amount);
    const instalments = dto.number_of_instalments;

    if (!Number.isSafeInteger(instalments) || instalments < 1) {
      throw new BadRequestException(
        'number_of_instalments must be a positive integer',
      );
    }

    const instalmentCount = BigInt(instalments);

    if (monthlyCents > advanceCents) {
      throw new BadRequestException(
        'monthly_recovery_amount cannot exceed the outstanding balance',
      );
    }

    if (
      monthlyCents * (instalmentCount - 1n) >= advanceCents ||
      monthlyCents * instalmentCount < advanceCents
    ) {
      throw new BadRequestException(
        'number_of_instalments is inconsistent with the advance and monthly recovery amounts',
      );
    }

    const startMatch = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(
      dto.recovery_start_month,
    );

    if (!startMatch || Number(startMatch[1]) < 1) {
      throw new BadRequestException(
        'recovery_start_month must use a valid YYYY-MM value',
      );
    }

    if (dto.recovery_start_month <= dto.request_date.slice(0, 7)) {
      throw new BadRequestException(
        'recovery_start_month must be after the request month',
      );
    }

    const startMonthIndex =
      Number(startMatch[1]) * 12 + Number(startMatch[2]) - 1;

    const finalMonthIndex = startMonthIndex + instalments - 1;
    const finalYear = Math.floor(finalMonthIndex / 12);
    const finalMonth = (finalMonthIndex % 12) + 1;

    if (finalYear > 9999) {
      throw new BadRequestException(
        'Expected final recovery month is outside the supported date range',
      );
    }

    return `${String(finalYear).padStart(4, '0')}-${String(finalMonth).padStart(2, '0')}`;
  }
}

function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== 'string') return false;

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < 1 || month < 1 || month > 12) return false;

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  return day >= 1 && day <= daysInMonth[month - 1];
}

function getBusinessDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value ?? '';

  return `${part('year')}-${part('month')}-${part('day')}`;
}
