
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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

@Injectable()
export class SalaryAdvancesService {
  constructor(
    @InjectRepository(EmployeeSalaryAdvance)
    private readonly advanceRepository: Repository<EmployeeSalaryAdvance>,
    @InjectRepository(Employee)
    private readonly employeeRepository: Repository<Employee>,
    private readonly dataSource: DataSource,
  ) {}

  async create(
    dto: CreateSalaryAdvanceDto,
  ): Promise<EmployeeSalaryAdvanceResponse> {
    const expectedFinalMonth = this.validateTerms(dto);
    const saved = await this.dataSource.transaction(async (manager) => {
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
        advance_amount: centsToNumber(
          amountToCents(dto.advance_amount),
        ),
        reason: dto.reason.trim(),
        request_date: new Date(`${dto.request_date}T00:00:00.000Z`),
        recovery_start_month: dto.recovery_start_month,
        monthly_recovery_amount: centsToNumber(
          amountToCents(dto.monthly_recovery_amount),
        ),
        number_of_instalments: dto.number_of_instalments,
        expected_final_recovery_month: expectedFinalMonth,
        recovered_amount: 0,
        outstanding_balance: dto.advance_amount,
        status: SalaryAdvanceStatus.PENDING_APPROVAL,
      });

      return manager.save(advance);
    });
    return this.findById(saved.id);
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
  ): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(id, (advance) => {
      this.requireStatus(advance, SalaryAdvanceStatus.PENDING_APPROVAL);
      advance.status = SalaryAdvanceStatus.APPROVED;
      advance.approved_by_id = userId;
      advance.approved_at = new Date();
    });
  }

  async reject(
    id: string,
    userId: string,
  ): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(id, (advance) => {
      this.requireStatus(advance, SalaryAdvanceStatus.PENDING_APPROVAL);
      advance.status = SalaryAdvanceStatus.REJECTED;
      advance.rejected_by_id = userId;
      advance.rejected_at = new Date();
    });
  }

  async activate(id: string): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(id, (advance) => {
      this.requireStatus(advance, SalaryAdvanceStatus.APPROVED);
      advance.status = SalaryAdvanceStatus.ACTIVE;
    });
  }

  async cancel(id: string): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(id, (advance) => {
      if (
        advance.status !== SalaryAdvanceStatus.PENDING_APPROVAL &&
        advance.status !== SalaryAdvanceStatus.APPROVED
      ) {
        throw new ConflictException(
          `Cannot cancel a salary advance with status ${advance.status}`,
        );
      }

      advance.status = SalaryAdvanceStatus.CANCELLED;
    });
  }

  async complete(id: string): Promise<EmployeeSalaryAdvanceResponse> {
    return this.transition(id, (advance) => {
      this.requireStatus(advance, SalaryAdvanceStatus.ACTIVE);

      if (amountToCents(advance.outstanding_balance, true) !== 0n) {
        throw new ConflictException(
          'A salary advance can be completed only when its outstanding balance is zero',
        );
      }

      advance.status = SalaryAdvanceStatus.COMPLETED;
    });
  }

  private async transition(
    id: string,
    change: (advance: EmployeeSalaryAdvance) => void,
  ): Promise<EmployeeSalaryAdvanceResponse> {
    return this.dataSource.transaction(async (manager) => {
      const advance = await manager
        .createQueryBuilder(EmployeeSalaryAdvance, 'advance')
        .where('advance.id = :id', { id })
        .setLock('pessimistic_write', undefined, ['advance'])
        .getOne();

      if (!advance) {
        throw new NotFoundException('Salary advance not found');
      }

      advance.employee = await manager.findOne(Employee, {
        where: { id: advance.employee_id },
      });

      change(advance);

      return toEmployeeSalaryAdvanceResponse(
        await manager.save(advance),
      );
    });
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
    const requestDate = dto.request_date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(requestDate)) {
      throw new BadRequestException(
        'request_date must use YYYY-MM-DD format',
      );
    }
    const parsedRequestDate = new Date(`${requestDate}T00:00:00.000Z`);
    if (
      Number.isNaN(parsedRequestDate.getTime()) ||
      parsedRequestDate.toISOString().slice(0, 10) !== requestDate
    ) {
      throw new BadRequestException('request_date must be a valid date');
    }
    const today = new Date();
    const todayDate = [
      today.getUTCFullYear(),
      String(today.getUTCMonth() + 1).padStart(2, '0'),
      String(today.getUTCDate()).padStart(2, '0'),
    ].join('-');
    if (requestDate > todayDate) {
      throw new BadRequestException(
        'request_date cannot be in the future',
      );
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

    const requestMonth = dto.request_date.slice(0, 7);
    if (dto.recovery_start_month <= requestMonth) {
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
