import { getVanillaModeName } from "../../../../common/Gamemode.ts";
import Select from "../ui/Select.tsx";

/** The base game modes a map can have (common/Gamemode.ts). */
export const GAME_MODES = [0, 1, 2, 3, 4];

/** Base game mode filter; -1 = all. */
export const ModeSelect = ({ value, modes, onChange, className }: {
  value: number;
  modes: number[];
  onChange: (mode: number) => void;
  className?: string;
}) => (
  <Select value={String(value)} onChange={(v) => onChange(Number(v))} aria-label="Game mode" className={className}>
    <option value="-1">All modes</option>
    {/* Keeps a mode from the URL selectable even when no map has it. */}
    {[...new Set(value >= 0 ? [...modes, value] : modes)].sort((a, b) => a - b).map((m) => (
      <option key={m} value={m}>{getVanillaModeName(m)}</option>
    ))}
  </Select>
);
