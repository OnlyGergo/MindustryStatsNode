import React from "react";
import { GamemodeInfo } from "../../../../common/models/GlobalStatsTypes.ts";
import { modeIdToIcon } from "../../util/mindustry.ts";

interface GamemodeSelectProps {
  value: GamemodeInfo | null;
  onChange: (gamemode: GamemodeInfo | null) => void;
  gamemodes: GamemodeInfo[];
}

/** Dropdown that opens the per-gamemode server group breakdown. */
export const GamemodeSelect: React.FC<GamemodeSelectProps> = ({ value, onChange, gamemodes }) => {
  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const selected = e.target.value === "" ? NaN : Number(e.target.value);
    onChange(gamemodes.find((gm) => gm.registryId === selected) ?? null);
  };

  return (
    <div className="relative w-full sm:w-auto max-w-full min-w-0">
      <select
        value={value?.registryId ?? ""}
        onChange={handleChange}
        className="btn appearance-none truncate w-full sm:w-auto max-w-full pl-3 pr-8 bg-surf2 focus:border-acc"
      >
        <option value="">🌐 All Gamemodes</option>
        {gamemodes.map((gm) => (
          <option key={gm.registryId} value={gm.registryId}>
            {modeIdToIcon(gm.gamemodeId)} {gm.cleanModeName} ({gm.serverCount} servers)
          </option>
        ))}
      </select>
      <div className="absolute inset-y-0 right-0 flex items-center pr-2.5 pointer-events-none text-dim">
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </div>
    </div>
  );
};

export default GamemodeSelect;
