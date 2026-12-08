import { useState, type FormEvent } from "react";
import { errorText } from "./error-text";

/** A form's submit: one at a time, with its error. `action` returns a message to refuse, or nothing. */
export function useSubmit(action: (form: FormData) => Promise<string | null | void>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError(null);
    setPending(true);
    try {
      setError((await action(form)) ?? null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }
  return { pending, error, onSubmit };
}
