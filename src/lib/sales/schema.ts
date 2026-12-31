export function isMissingColumn(
  error: { code?: string; message?: string } | null | undefined,
  column: string,
): boolean {
  if (!error) {
    return false;
  }

  const message = error.message ?? "";
  return (
    message.includes(column) &&
    (error.code === "42703" ||
      error.code === "PGRST204" ||
      message.includes("does not exist") ||
      message.includes("Could not find the"))
  );
}

export function isMissingRelation(
  error: { code?: string; message?: string } | null | undefined,
  relation: string,
): boolean {
  if (!error) {
    return false;
  }

  const message = error.message ?? "";
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    message.includes(relation) ||
    message.includes("Could not find the table")
  );
}
