export type CsvColumnSelector = number | string;

export interface BankStatementCsvMapping {
  date: CsvColumnSelector;
  description: CsvColumnSelector;
  debit?: CsvColumnSelector | null;
  credit?: CsvColumnSelector | null;
  amount?: CsvColumnSelector | null;
  direction?: CsvColumnSelector | null;
  balance?: CsvColumnSelector | null;
  reference?: CsvColumnSelector | null;
}

export interface BankStatementImportRequest {
  bank_account_id: string;
  csv: string;
  opening_balance: number;
  closing_balance: number;
  mapping?: BankStatementCsvMapping;
}
