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

/**
 * Validates State, State Code, and their alignment with GSTIN prefix.
 */
export function validateStateAndCode(
  state: string,
  stateCode: string,
  gstin?: string,
): { valid: boolean; error?: string } {
  if (!state || !state.trim()) {
    return { valid: false, error: 'State is mandatory for GST treatment.' };
  }

  if (!stateCode || !stateCode.trim()) {
    return { valid: false, error: 'State Code is mandatory for GST treatment.' };
  }

  const cleanCode = stateCode.trim();
  const cleanState = state.trim().toLowerCase();

  const matchedByCode = INDIAN_STATES.find((s) => s.code === cleanCode);
  if (!matchedByCode) {
    return {
      valid: false,
      error: `Invalid State Code "${cleanCode}". Expected a valid 2-digit Indian GST state code (e.g., 33 for Tamil Nadu).`,
    };
  }

  // Check state name compatibility (loose substring or direct match)
  const normalizedStateName = matchedByCode.name.toLowerCase();
  const isStateMatch =
    normalizedStateName.includes(cleanState) || cleanState.includes(normalizedStateName);

  if (!isStateMatch) {
    return {
      valid: false,
      error: `State "${state.trim()}" does not match State Code "${cleanCode}" (${matchedByCode.name}).`,
    };
  }

  // If GSTIN is supplied, the first 2 characters must match the state code
  if (gstin && gstin.trim()) {
    const gstinPrefix = gstin.trim().slice(0, 2).toUpperCase();
    if (gstinPrefix !== cleanCode) {
      return {
        valid: false,
        error: `GSTIN state prefix "${gstinPrefix}" does not match State Code "${cleanCode}".`,
      };
    }
  }

  return { valid: true };
}
