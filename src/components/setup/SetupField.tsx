"use client";

import { useId } from "react";

type SetupFieldProps = React.InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
  hint?: string;
};

export function SetupField({ label, error, hint, ...input }: SetupFieldProps) {
  const id = useId();
  const noteId = `${id}-note`;

  return (
    <div className="space-y-2 text-sm">
      <label htmlFor={id} className="block font-medium text-foreground">
        {label}
      </label>
      <input
        id={id}
        className="app-field"
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? noteId : undefined}
        {...input}
      />
      {error ? (
        <p id={noteId} className="field-error">
          {error}
        </p>
      ) : hint ? (
        <p id={noteId} className="text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
