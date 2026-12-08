import VendorBillsClientPage from './vendorbillclient';

// The root AuthGuard intentionally withholds protected route children
// while authentication is being checked.
export const instant = false;

export default function Page() {
  return <VendorBillsClientPage />;
}