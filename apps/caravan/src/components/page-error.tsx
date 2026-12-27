import { ErrorState } from "@foundry/ui/admin/error-state";
import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { errorText } from "./lib/error-text";

/** A page that could not load: a toast, and a Retry where the page would be. */
export function PageError({ error }: ErrorComponentProps) {
  const router = useRouter();
  return <ErrorState error={error} errorText={errorText} onRetry={() => void router.invalidate()} />;
}
