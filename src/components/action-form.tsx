"use client";

import { useActionState } from "react";

export function ActionForm({ action, children, submitLabel, buttonClassName, className }: {
  action: (state: { message?: string }, data: FormData) => Promise<{ message?: string }>;
  children: React.ReactNode;
  submitLabel: string;
  buttonClassName?: string;
  /** Extra class on the form, for a compact layout inside a table cell. */
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return <form action={formAction} className={className ? `form ${className}` : "form"}>
    {children}
    {state.message && <p className="message">{state.message}</p>}
    <button className={buttonClassName} disabled={pending}>{pending ? "Working..." : submitLabel}</button>
  </form>;
}
