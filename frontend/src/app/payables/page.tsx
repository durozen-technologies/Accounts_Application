import PayablesClientPage from './client-page';

// The root AuthGuard intentionally withholds protected route children while
// authentication is being checked. Next.js cannot instant-validate this
// segment when an unauthenticated navigation is redirected to /login.
export const instant = false;

export default function PayablesPage() {
  return <PayablesClientPage />;
}
