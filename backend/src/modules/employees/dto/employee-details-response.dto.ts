import { Employee } from '../entities/employee.entity';

export type EmployeeDetailsResponse = Pick<
  Employee,
  | 'id'
  | 'employee_code'
  | 'name'
  | 'department'
  | 'designation'
  | 'joining_date'
  | 'status'
  | 'basic_salary'
  | 'hra'
  | 'allowances'
  | 'incentives'
  | 'deductions'
>;
