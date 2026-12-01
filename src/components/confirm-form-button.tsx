"use client";

/**
 * A button that asks "are you sure?" before running a server action with some hidden fields.
 * For things that cannot be undone, such as removing a reel.
 */
export function ConfirmFormButton({ action, fields, label, question, className = "secondary" }: {
  action: (formData: FormData) => void | Promise<void>;
  fields: Record<string, string>;
  label: string;
  question: string;
  className?: string;
}) {
  return <form action={action} onSubmit={(event) => { if (!window.confirm(question)) event.preventDefault(); }}>
    {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <button className={className}>{label}</button>
  </form>;
}
