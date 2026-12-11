export interface IndianState {
  code: string;
  name: string;
}

export const INDIAN_STATES: IndianState[] = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' },
  { code: '99', name: 'Centre Jurisdiction' },
];

export function validateGSTINFormat(gstin: string): { valid: boolean; error?: string } {
  const cleanGstin = gstin.toUpperCase();
  if (cleanGstin.length !== 15) {
    return {
      valid: false,
      error: 'GSTIN must be exactly 15 characters.',
    };
  }

  if (!/^[A-Z0-9]{15}$/.test(cleanGstin)) {
    return {
      valid: false,
      error: 'GSTIN may contain only letters and numbers.',
    };
  }

  return { valid: true };
}

/**
 * Validates the selected Indian state and its two-digit GST code.
 * Loose matching ignores spaces, hyphens, and case (e.g. "tamilnadu" matches "Tamil Nadu").
 */
export function validateStateAndCode(
  state: string,
  stateCode: string,
): { valid: boolean; error?: string; canonicalName?: string; code?: string } {
  if (!state || !state.trim()) {
    return { valid: false, error: 'State is mandatory for GST treatment.' };
  }

  if (!stateCode || !stateCode.trim()) {
    return { valid: false, error: 'State Code is mandatory for GST treatment.' };
  }

  const cleanCode = stateCode.trim().padStart(2, '0');
  const cleanState = state.trim().toLowerCase().replace(/[\s\-_]+/g, '');

  const matchedByCode = INDIAN_STATES.find((s) => s.code === cleanCode);
  if (!matchedByCode) {
    return {
      valid: false,
      error: `Invalid State Code "${cleanCode}". Expected a valid 2-digit Indian GST state code (e.g., 33 for Tamil Nadu).`,
    };
  }

  // Check state name compatibility (ignoring spaces, hyphens and case)
  const normalizedStateName = matchedByCode.name.toLowerCase().replace(/[\s\-_]+/g, '');
  const isStateMatch =
    normalizedStateName.includes(cleanState) ||
    cleanState.includes(normalizedStateName) ||
    matchedByCode.name.toLowerCase().includes(state.trim().toLowerCase());

  if (!isStateMatch) {
    return {
      valid: false,
      error: `State "${state.trim()}" does not match State Code "${cleanCode}" (${matchedByCode.name}).`,
    };
  }

  return { valid: true, canonicalName: matchedByCode.name, code: matchedByCode.code };
}
