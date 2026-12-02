
'use client';

export type SensitiveEmployeeFields = {
  pan: string;
  uan: string;
  esi_number: string;
  bank_name: string;
  bank_account_number: string;
  bank_ifsc: string;
};

type Props = {
  value: SensitiveEmployeeFields;
  mode: 'create' | 'edit';
  onChange: (field: keyof SensitiveEmployeeFields, value: string) => void;
};

const inputClass =
  'w-full min-w-0 px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]';

// Known bank name and IFSC prefixes
const bankPrefixes: Record<string, string[]> = {
  'indian overseas bank': ['IOBA'],
  'iob': ['IOBA'],
  'state bank of india': ['SBIN'],
  'sbi': ['SBIN'],
  'hdfc bank': ['HDFC'],
  'hdfc': ['HDFC'],
  'icici bank': ['ICIC'],
  'icici': ['ICIC'],
  'canara bank': ['CNRB'],
  'bank of baroda': ['BARB'],
  'bob': ['BARB'],
  'union bank of india': ['UBIN'],
  'union bank': ['UBIN'],
  'punjab national bank': ['PUNB'],
  'pnb': ['PUNB'],
  'axis bank': ['UTIB'],
  'axis': ['UTIB'],
  'kotak mahindra bank': ['KKBK'],
  'kotak': ['KKBK'],
  'indian bank': ['IDIB'],
  'federal bank': ['FDRL'],
  'yes bank': ['YESB'],
  'idbi bank': ['IBKL'],
  'idbi': ['IBKL'],
  'central bank of india': ['CBIN'],
};

function getBankPrefixes(bankName: string): string[] | undefined {
  return bankPrefixes[bankName.trim().toLowerCase()];
}

export default function EmployeeSensitiveFields({
  value,
  mode,
  onChange,
}: Props) {
  const editMode = mode === 'edit';

  const prefixes = getBankPrefixes(value.bank_name);

  const ifscMismatch =
    !!prefixes &&
    value.bank_ifsc.length === 11 &&
    !prefixes.some((prefix) => value.bank_ifsc.startsWith(prefix));

  const ifscInputRef = (element: HTMLInputElement | null) => {
    element?.setCustomValidity(
      ifscMismatch ? 'Bank Name and IFSC code do not match.' : ''
    );
  };

  return (
    <section className="border-t border-[#e8edf3] pt-3 space-y-3">
      <div>
        <h4 className="font-bold text-[#17223a]">
          Sensitive Employee Details
        </h4>

        <p className="mt-1 text-[11px] text-[#758195]">
          {editMode
            ? 'Optional. Leave a field blank to keep its existing value unchanged.'
            : 'Optional details. Supplied values are securely encrypted when saved.'}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">

        {/* PAN */}
        <div>
          <label className="block font-bold text-[#17223a] mb-1">
            PAN
          </label>

          <input
            type="text"
            autoComplete="off"
            maxLength={10}
            pattern="[A-Z]{5}[0-9]{4}[A-Z]"
            title="Enter a valid 10-character PAN (ABCDE1234F)."
            value={value.pan}
            onChange={(event) =>
              onChange(
                'pan',
                event.target.value
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, '')
                  .slice(0, 10)
              )
            }
            placeholder="ABCDE1234F"
            className={inputClass}
          />
          <p className="text-[10px] text-[#758195] mt-1">
            Maximum 10 characters
          </p>
        </div>

        {/* UAN */}
        <div>
          <label className="block font-bold text-[#17223a] mb-1">
            UAN
          </label>

          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={12}
            pattern="[0-9]{12}"
            title="UAN must contain exactly 12 digits."
            value={value.uan}
            onChange={(event) =>
              onChange(
                'uan',
                event.target.value.replace(/\D/g, '').slice(0, 12)
              )
            }
            className={inputClass}
          />
          <p className="text-[10px] text-[#758195] mt-1">
            Maximum 12 digits
          </p>
        </div>

        {/* ESI Number */}
        <div>
          <label className="block font-bold text-[#17223a] mb-1">
            ESI Number
          </label>

          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={10}
            pattern="[0-9]{10}"
            title="ESI number must contain exactly 10 digits."
            value={value.esi_number}
            onChange={(event) =>
              onChange(
                'esi_number',
                event.target.value.replace(/\D/g, '').slice(0, 10)
              )
            }
            className={inputClass}
          />
          <p className="text-[10px] text-[#758195] mt-1">
            Maximum 10 digits
          </p>
        </div>

        {/* Bank Name */}
        <div>
          <label className="block font-bold text-[#17223a] mb-1">
            Bank Name
          </label>

          <input
            type="text"
            autoComplete="off"
            maxLength={100}
            value={value.bank_name}
            onChange={(event) =>
              onChange('bank_name', event.target.value.slice(0, 100))
            }
            placeholder="Indian Overseas Bank"
            className={inputClass}
          />
          <p className="text-[10px] text-[#758195] mt-1">
            Maximum 100 characters
          </p>
        </div>

        {/* Bank Account Number */}
        <div>
          <label className="block font-bold text-[#17223a] mb-1">
            Bank Account Number
          </label>

          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={18}
            pattern="[0-9]{9,18}"
            title="Bank account number must contain 9 to 18 digits."
            value={value.bank_account_number}
            onChange={(event) =>
              onChange(
                'bank_account_number',
                event.target.value.replace(/\D/g, '').slice(0, 18)
              )
            }
            className={inputClass}
          />
          <p className="text-[10px] text-[#758195] mt-1">
            9 to 18 digits
          </p>
        </div>

        {/* IFSC */}
        <div>
          <label className="block font-bold text-[#17223a] mb-1">
            IFSC
          </label>

          <input
            ref={ifscInputRef}
            type="text"
            autoComplete="off"
            maxLength={11}
            pattern="[A-Z]{4}0[A-Z0-9]{6}"
            title="Enter a valid 11-character IFSC code."
            value={value.bank_ifsc}
            onChange={(event) =>
              onChange(
                'bank_ifsc',
                event.target.value
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, '')
                  .slice(0, 11)
              )
            }
            placeholder="SBIN0001234"
            className={inputClass}
          />

          <p className="text-[10px] text-[#758195] mt-1">
            11 characters
          </p>

          {ifscMismatch && (
            <p className="text-red-600 text-xs mt-1">
              Bank Name and IFSC code do not match.
            </p>
          )}
        </div>

      </div>
    </section>
  );
}
