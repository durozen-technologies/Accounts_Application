import ReportClientPage from './report-client';

// The root AuthGuard intentionally withholds protected route children
// while authentication is being checked.
export const instant = false;

export default function Page() {
  return <ReportClientPage />;
}