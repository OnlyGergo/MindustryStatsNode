/** One row of a sidebar list; `selected` marks the page that is open beside it. */
export const listRowClass = (selected: boolean): string =>
  `group px-3 py-2.5 flex items-start justify-between gap-3 transition-colors ${
    selected ? "bg-acc/12 shadow-[inset_3px_0_0_var(--acc)]" : "hover:bg-surf2"
  }`;

/** The box around a run of rows: a rounded card on mobile, edge to edge in the sidebar. */
export const listBoxClass =
  "mx-3 split:m-0 bg-surf split:bg-transparent border border-bd split:border-0 split:border-b rounded-ui split:rounded-none overflow-hidden";
