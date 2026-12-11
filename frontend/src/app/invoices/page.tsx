import InvoicesClientPage from './invoices-client';

// AuthGuard withholds route content while checking authentication, so this
// segment cannot be validated for instant navigation.
export const instant = false;

export default function InvoicesPage() {
  return <InvoicesClientPage />;
}
