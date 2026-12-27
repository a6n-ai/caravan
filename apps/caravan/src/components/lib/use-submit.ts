import { useState, type FormEvent } from "react";
import { errorText } from "./error-text";
import { showError } from "@foundry/ui/toast";

/** A form's submit: one at a time, its failure a toast. `action` returns a message to refuse, or nothing. */
export function useSubmit(action: (form: FormData) => Promise<string | null | void>) {
  const [pending, setPending] = useState(false);
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    try {
      showError((await action(form)) ?? null);
    } catch (err) {
      showError(errorText(err));
    } finally {
      setPending(false);
    }
  }
  return { pending, onSubmit };
}
