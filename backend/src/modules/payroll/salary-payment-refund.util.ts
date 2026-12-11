import { EntityManager, In } from 'typeorm';
import { AccountTransaction } from '../cash-bank/entities/account-transaction.entity';
import { AccountTransactionType } from '../../shared/enums/account-transaction-type.enum';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { amountToCents } from './dto/salary-advance-response.dto';

export async function getPostedSalaryPaymentRefundTotals(
  manager: EntityManager,
  paymentIds: string[],
): Promise<Map<string, bigint>> {
  if (paymentIds.length === 0) return new Map();

  const refunds = await manager.find(AccountTransaction, {
    where: {
      salary_payment_id: In(paymentIds),
      transaction_type: AccountTransactionType.RECEIPT,
    },
  });
  const journalIds = [
    ...new Set(
      refunds
        .filter(
          (refund) =>
            refund.reference_type === 'JOURNAL' && refund.reference_id,
        )
        .map((refund) => refund.reference_id!),
    ),
  ];
  const journals =
    journalIds.length > 0
      ? await manager.find(JournalEntry, { where: { id: In(journalIds) } })
      : [];
  const postedJournalIds = new Set(
    journals
      .filter(
        (journal) =>
          journal.status === JournalStatus.POSTED && !journal.reversed_by_id,
      )
      .map((journal) => journal.id),
  );
  const totals = new Map<string, bigint>();

  for (const refund of refunds) {
    if (
      !refund.salary_payment_id ||
      !refund.reference_id ||
      !postedJournalIds.has(refund.reference_id)
    ) {
      continue;
    }
    totals.set(
      refund.salary_payment_id,
      (totals.get(refund.salary_payment_id) ?? 0n) +
        amountToCents(refund.amount, true),
    );
  }

  return totals;
}
