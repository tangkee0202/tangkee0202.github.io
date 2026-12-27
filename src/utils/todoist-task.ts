export type TodoistTaskLink = {
  id: string;
  accountId: string;
  recurring: boolean;
};

export type TodoistItem = {
  id: string;
  title: string;
  notes: string;
  dueDate: string | null;
  recurring: boolean;
  done: boolean;
  deleted: boolean;
};

export function parseTodoistEstimate(title: string) {
  const suffix =
    /\s*(?:\((\d{1,2})\)|\[(\d{1,2})\]|(?:\s+(?:[x×#*🍅/]\s*)?|[#*×🍅]\s*)(\d{1,2}))\s*$/iu.exec(
      title
    );
  const estimate = Number(suffix?.[1] ?? suffix?.[2] ?? suffix?.[3]);
  const name = suffix ? title.slice(0, suffix.index).trimEnd() : "";

  return name && estimate >= 1 && estimate <= 99
    ? { name, estimate }
    : { name: title.trim(), estimate: null };
}

export function compareTaskDueDates(
  first: string | null | undefined,
  second: string | null | undefined
) {
  if (first === second || (!first && !second)) return 0;
  if (!first) return 1;
  if (!second) return -1;
  return first.localeCompare(second);
}
