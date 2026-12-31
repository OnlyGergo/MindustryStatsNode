import React from "react";
import { GamemodeInfo } from "../../../../common/models/GlobalStatsTypes.ts";
import Select from "../ui/Select.tsx";
import { modeIdToIcon } from "../../util/mindustry.ts";

interface GamemodeSelectProps {
  value: GamemodeInfo | null;
  onChange: (gamemode: GamemodeInfo | null) => void;
  gamemodes: GamemodeInfo[];
}

/** Dropdown that opens the per-gamemode server group breakdown. */
export const GamemodeSelect: React.FC<GamemodeSelectProps> = ({ value, onChange, gamemodes }) => {
  const handleChange = (raw: string) => {
    const selected = raw === "" ? NaN : Number(raw);
    onChange(gamemodes.find((gm) => gm.registryId === selected) ?? null);
  };

  return (
    <Select
      value={String(value?.registryId ?? "")}
      onChange={handleChange}
      aria-label="Gamemode"
      className="w-full sm:w-auto"
      wrapperClassName="w-full sm:w-auto"
    >
      <option value="">🌐 All Gamemodes</option>
      {gamemodes.map((gm) => (
        <option key={gm.registryId} value={gm.registryId}>
          {modeIdToIcon(gm.gamemodeId)} {gm.cleanModeName} ({gm.serverCount} servers)
        </option>
      ))}
    </Select>
  );
};

export default GamemodeSelect;
