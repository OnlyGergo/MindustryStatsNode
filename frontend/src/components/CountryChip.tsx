/** Small bordered country code beside a server's name. */
export const CountryChip = ({ code }: { code: string }) => (
  <span
    className="shrink-0 text-[10px] font-bold text-dim border border-bd rounded-[3px] px-1 leading-[15px]"
    title={code}
  >
    {code}
  </span>
);
