/** The empty space in place of rows that are not in the page. Screen readers count the rows. */
export function RowGap({ height }: { height: number }) {
  return (
    <li
      role="presentation"
      aria-hidden="true"
      data-row-gap
      className="m-0 box-border border-0 p-0"
      style={{ height }}
    />
  );
}
